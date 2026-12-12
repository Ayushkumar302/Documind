// lib/api.ts
// The ONLY file that knows the backend URL and where the auth token lives.
// Pages call these typed helpers and never touch fetch/localStorage directly.

export const API_URL =
  process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:8800";

const TOKEN_KEY = "documind_token";
const EMAIL_KEY = "documind_email";

// ---------- Types (mirror the FastAPI responses) ----------

export type DocumentStatus = "processing" | "ready" | "failed";

export interface DocumentInfo {
  id: number;
  filename: string;
  status: DocumentStatus;
  page_count: number | null;
  created_at: string;
}

export interface Citation {
  page: number;
  chunk_id: number;
  preview: string;
}

export interface Conversation {
  id: number;
  created_at: string;
}

export interface Message {
  role: "user" | "assistant";
  content: string;
  citations: Citation[] | null;
  created_at: string;
}

export interface AuthResponse {
  token: string;
  email: string;
}

// When email verification is on, signing up returns this instead of a token.
export interface CheckEmailResponse {
  verification_required: true;
  message: string;
}

// Events that arrive on the /ask Server-Sent Events stream.
export type AskEvent =
  | { type: "meta"; conversation_id: number }
  | { type: "token"; text: string }
  | {
      type: "done";
      citations: Citation[];
      tokens_in: number | null;
      tokens_out: number | null;
      latency_ms: number;
    }
  | { type: "error"; message: string };

// Error thrown for any non-2xx response, carrying the HTTP status
// so pages can react to specific codes (e.g. 429 rate limit).
export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = "ApiError";
    this.status = status;
  }
}

// Turns anything caught in a try/catch into a message we can show.
export function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : "Something went wrong.";
}

// ---------- Token storage (localStorage) ----------
// localStorage only exists in the browser, so only call these from
// event handlers, effects, or components rendered with use(browser()).

export function getToken(): string | null {
  return localStorage.getItem(TOKEN_KEY);
}

export function getEmail(): string | null {
  return localStorage.getItem(EMAIL_KEY);
}

function saveSession(auth: AuthResponse) {
  localStorage.setItem(TOKEN_KEY, auth.token);
  localStorage.setItem(EMAIL_KEY, auth.email);
}

export function logout() {
  localStorage.removeItem(TOKEN_KEY);
  localStorage.removeItem(EMAIL_KEY);
}

// ---------- Low-level request helper ----------

// FastAPI errors look like {"detail": "message"}, or for 422 validation
// errors {"detail": [{"loc": [...], "msg": "...", ...}, ...]}.
// Turn either shape into one readable sentence.
async function readErrorMessage(res: Response): Promise<string> {
  try {
    const body = await res.json();
    const detail = body?.detail;
    if (typeof detail === "string") return detail;
    if (Array.isArray(detail)) {
      return detail
        .map((d: { loc?: unknown[]; msg?: string }) => {
          // loc is like ["body", "password"]; keep the last part as the field name.
          const field = Array.isArray(d.loc) ? d.loc[d.loc.length - 1] : null;
          const msg = d.msg ?? "Invalid value";
          return field && field !== "body" ? `${field}: ${msg}` : msg;
        })
        .join("; ");
    }
  } catch {
    // Body wasn't JSON; fall through to a generic message.
  }
  if (res.status === 429) return "Too many requests. Please wait a moment.";
  return `Request failed (${res.status} ${res.statusText})`;
}

// Session expired / token invalid: forget the token and go to the login page.
// A full page load (not router.push) guarantees every page state is reset.
function handleUnauthorized() {
  logout();
  if (window.location.pathname !== "/login") {
    window.location.replace("/login");
  }
}

interface RequestOptions extends RequestInit {
  auth?: boolean; // attach the Bearer token (default true)
}

// Sends a request and returns the raw Response if it was OK (2xx),
// otherwise throws an ApiError with a readable message.
async function request(path: string, options: RequestOptions = {}) {
  const { auth = true, headers, ...init } = options;
  const finalHeaders = new Headers(headers);

  if (auth) {
    const token = getToken();
    if (token) finalHeaders.set("Authorization", `Bearer ${token}`);
  }

  let res: Response;
  try {
    res = await fetch(`${API_URL}${path}`, { ...init, headers: finalHeaders });
  } catch (err) {
    // Request cancelled on purpose (e.g. user left the page): pass it on.
    if (init.signal?.aborted) throw err;
    // Otherwise fetch only rejects on network failures (server down, CORS, offline).
    throw new ApiError(0, "Cannot reach the server. Is the backend running?");
  }

  if (!res.ok) {
    // A 401 on an authenticated call means our token is no longer valid.
    // (A 401 from /auth/login just means wrong password, so skip that.)
    if (res.status === 401 && auth) handleUnauthorized();
    throw new ApiError(res.status, await readErrorMessage(res));
  }
  return res;
}

// Same as request(), but parses the JSON body.
async function requestJson<T>(path: string, options?: RequestOptions) {
  const res = await request(path, options);
  return (await res.json()) as T;
}

function jsonBody(data: unknown): RequestInit {
  return {
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  };
}

// ---------- Auth ----------

export async function login(email: string, password: string) {
  const auth = await requestJson<AuthResponse>("/auth/login", {
    method: "POST",
    auth: false,
    ...jsonBody({ email, password }),
  });
  saveSession(auth);
  return auth;
}

// Returns "signed-in" (no email step, e.g. local development) or
// "check-email" (production: the user must click the link we emailed first).
export async function register(email: string, password: string) {
  const result = await requestJson<AuthResponse | CheckEmailResponse>("/auth/register", {
    method: "POST",
    auth: false,
    ...jsonBody({ email, password }),
  });
  if ("token" in result) {
    saveSession(result);
    return "signed-in" as const;
  }
  return "check-email" as const;
}

// The link in the verification email lands on /verify?token=...; this confirms
// the email and signs the user in.
export async function verifyEmail(token: string) {
  const auth = await requestJson<AuthResponse>("/auth/verify", {
    method: "POST",
    auth: false,
    ...jsonBody({ token }),
  });
  saveSession(auth);
  return auth;
}

export async function resendVerification(email: string) {
  await requestJson<CheckEmailResponse>("/auth/resend-verification", {
    method: "POST",
    auth: false,
    ...jsonBody({ email }),
  });
}

// Log out on the server too: this revokes every token for this account (all
// devices), so a stolen token stops working. Then forget it locally.
export async function signOut() {
  try {
    await request("/auth/logout", { method: "POST" });
  } catch {
    // Already invalid or offline: still clear the local session below.
  }
  logout();
}

export function getMe() {
  return requestJson<{ id: number; email: string }>("/auth/me");
}

// ---------- Documents ----------

export const MAX_UPLOAD_BYTES = 20 * 1024 * 1024; // 20 MB, same limit as the backend

export function uploadDocument(file: File) {
  // multipart/form-data: let the browser set the Content-Type header itself,
  // because it must include the generated "boundary" string.
  const form = new FormData();
  form.append("file", file);
  return requestJson<{ document_id: number; status: DocumentStatus }>(
    "/upload",
    { method: "POST", body: form },
  );
}

export function listDocuments() {
  return requestJson<DocumentInfo[]>("/documents");
}

export function getDocument(id: number | string) {
  return requestJson<DocumentInfo>(`/documents/${id}`);
}

export async function deleteDocument(id: number) {
  await request(`/documents/${id}`, { method: "DELETE" }); // 204, no body
}

// ---------- Conversations ----------

export function listConversations(documentId: number | string) {
  return requestJson<Conversation[]>(`/documents/${documentId}/conversations`);
}

export function getMessages(conversationId: number) {
  return requestJson<Message[]>(`/conversations/${conversationId}/messages`);
}

// ---------- Ask (streaming) ----------

// POST /ask returns a Server-Sent Events stream. EventSource can't send a
// POST body or an Authorization header, so we read the stream by hand:
//   - each event is a line "data: <json>" followed by a blank line ("\n\n")
//   - a network chunk may contain several events, or only half of one,
//     so we keep a text buffer and only parse complete events.
// onEvent is called once per parsed event, in order.
export async function askQuestion(
  params: {
    document_id: number;
    question: string;
    conversation_id: number | null;
  },
  onEvent: (event: AskEvent) => void,
  signal?: AbortSignal,
) {
  // Errors that happen before streaming starts (404, 409, 429) are normal
  // JSON errors, so request() throws an ApiError for them.
  const res = await request("/ask", {
    method: "POST",
    signal,
    ...jsonBody(params),
  });
  if (!res.body) throw new ApiError(0, "The server sent an empty response.");

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  while (true) {
    const { value, done } = await reader.read();
    if (done) break;

    // { stream: true } keeps multi-byte characters (e.g. emoji) that are
    // split across two chunks from turning into garbage.
    buffer += decoder.decode(value, { stream: true });
    // Some servers send "\r\n" line endings; normalise them.
    buffer = buffer.replace(/\r\n/g, "\n");

    // Every "\n\n" marks the end of one complete event.
    let boundary = buffer.indexOf("\n\n");
    while (boundary !== -1) {
      const rawEvent = buffer.slice(0, boundary);
      buffer = buffer.slice(boundary + 2);
      parseEvent(rawEvent, onEvent);
      boundary = buffer.indexOf("\n\n");
    }
  }

  // Flush anything left if the stream ended without a final blank line.
  buffer += decoder.decode();
  if (buffer.trim()) parseEvent(buffer, onEvent);
}

// One SSE event can have several "data:" lines; their contents are joined.
// Lines starting with ":" are comments/keep-alives and are ignored.
function parseEvent(rawEvent: string, onEvent: (event: AskEvent) => void) {
  const data = rawEvent
    .split("\n")
    .filter((line) => line.startsWith("data:"))
    .map((line) => line.slice(5).replace(/^ /, ""))
    .join("\n");
  if (!data) return;

  let event: AskEvent;
  try {
    event = JSON.parse(data) as AskEvent;
  } catch {
    console.warn("Skipping malformed SSE event:", data);
    return;
  }
  onEvent(event);
}
