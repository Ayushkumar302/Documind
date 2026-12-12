import json
import re
import time
from contextlib import asynccontextmanager

import psycopg
from fastapi import BackgroundTasks, Depends, FastAPI, HTTPException, Request, Response, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import StreamingResponse
from psycopg.types.json import Jsonb
from pydantic import BaseModel, Field, field_validator

from auth import (
    create_token,
    create_verify_token,
    get_current_user,
    hash_password,
    read_verify_token,
    verify_password,
)
from config import (
    APP_URL,
    ASK_LIMIT_PER_DAY,
    ASK_LIMIT_PER_MINUTE,
    CORS_ORIGINS,
    LOGIN_LIMIT_PER_EMAIL_PER_15_MIN,
    LOGIN_LIMIT_PER_IP_PER_MINUTE,
    MAX_UPLOAD_BYTES,
    REQUIRE_EMAIL_VERIFICATION,
    UPLOAD_LIMIT_PER_DAY,
    UPLOAD_LIMIT_PER_MINUTE,
)
from db import init_db, pool
from mailer import send_email
from rag.generate import cited_chunks, stream_answer
from rag.indexer import index_document
from rag.reranker import rerank
from rag.retriever import search
from rag.rewrite import rewrite_query
from rate_limit import check_rate_limit


@asynccontextmanager
async def lifespan(app: FastAPI):
    init_db()  # create tables if they don't exist (handy on a fresh Neon database)
    pool.open(wait=True)
    # Indexing runs inside this process. If the server restarted mid-indexing, those
    # documents would say "processing" forever, so mark them failed (user can re-upload).
    with pool.connection() as conn:
        conn.execute("UPDATE documents SET status = 'failed' WHERE status = 'processing'")
    yield
    pool.close()


app = FastAPI(title="DocuMind API", lifespan=lifespan)

# Allow the Next.js frontend (another origin) to call this API from the browser.
app.add_middleware(
    CORSMiddleware,
    allow_origins=CORS_ORIGINS,
    allow_methods=["GET", "POST", "DELETE"],
    allow_headers=["Authorization", "Content-Type"],
)


@app.middleware("http")
async def security_headers(request: Request, call_next):
    """Headers that tell browsers to be strict with our responses."""
    response = await call_next(request)
    response.headers["X-Content-Type-Options"] = "nosniff"  # don't guess file types
    response.headers["X-Frame-Options"] = "DENY"  # nobody may embed the API in a frame
    response.headers["Referrer-Policy"] = "no-referrer"
    response.headers["Strict-Transport-Security"] = "max-age=31536000"  # HTTPS only (ignored on http)
    return response


# ---------- Request bodies (validated automatically by Pydantic) ----------


class AuthBody(BaseModel):
    email: str = Field(min_length=3, max_length=254)
    password: str = Field(min_length=8, max_length=72)

    @field_validator("password")
    @classmethod
    def password_fits_bcrypt(cls, value: str) -> str:
        # bcrypt only accepts 72 BYTES. Non-English characters take 2-4 bytes each,
        # so a 72-character password can still be too long.
        if len(value.encode("utf-8")) > 72:
            raise ValueError("Password is too long (max 72 bytes)")
        return value


class TokenBody(BaseModel):
    token: str = Field(min_length=10, max_length=2000)


class EmailBody(BaseModel):
    email: str = Field(min_length=3, max_length=254)


class AskBody(BaseModel):
    document_id: int
    question: str = Field(min_length=1, max_length=2000)
    conversation_id: int | None = None


# ---------- Helpers ----------


def get_owned_document(doc_id: int, user_id: int) -> dict:
    """Return the document only if this user owns it. Otherwise 404 (not 403),
    so nobody can even learn that someone else's document id exists."""
    with pool.connection() as conn:
        doc = conn.execute(
            "SELECT id, filename, status, page_count, created_at FROM documents "
            "WHERE id = %s AND owner_id = %s",
            (doc_id, user_id),
        ).fetchone()
    if doc is None:
        raise HTTPException(404, "Document not found")
    return doc


def client_ip(request: Request) -> str:
    # Behind Render's proxy, uvicorn's --proxy-headers option (see Dockerfile) puts the
    # real visitor's address from X-Forwarded-For here, instead of the proxy's address.
    return request.client.host if request.client else "unknown"


def check_daily_limit(user_id: int, kind: str, limit: int) -> None:
    """Count this user's actions in the last 24 hours from Postgres and record this one.
    Stored in the database, so restarting the server can't reset it, and deleting a
    document doesn't give the uploads back (usage_events has no link to documents)."""
    with pool.connection() as conn:
        used = conn.execute(
            "SELECT count(*) AS n FROM usage_events "
            "WHERE user_id = %s AND kind = %s AND created_at > now() - interval '24 hours'",
            (user_id, kind),
        ).fetchone()["n"]
        if used >= limit:
            raise HTTPException(429, f"Daily limit reached ({limit} per day). Try again tomorrow.")
        conn.execute("INSERT INTO usage_events (user_id, kind) VALUES (%s, %s)", (user_id, kind))


def send_verification(user_id: int, email: str) -> None:
    link = f"{APP_URL}/verify?token={create_verify_token(user_id)}"
    send_email(
        email,
        "Confirm your DocuMind account",
        f"Click this link to confirm your email address:\n\n{link}\n\n"
        "It works for 24 hours. If you didn't sign up, you can ignore this email.",
    )


def sse(event: dict) -> str:
    """Format one Server-Sent Event: 'data: {...}' followed by a blank line."""
    return f"data: {json.dumps(event)}\n\n"


# ---------- Health ----------


@app.get("/")
def root():
    return {"status": "ok", "service": "DocuMind API"}


@app.get("/health/db")
def health_db():
    with pool.connection() as conn:
        row = conn.execute("SELECT count(*) AS users FROM users").fetchone()
    return {"database": "connected", "users": row["users"]}


# ---------- Auth ----------


# A bcrypt hash of a random password: checked when the email doesn't exist, so a
# wrong email takes as long as a wrong password and timing can't reveal accounts.
_DUMMY_HASH = hash_password("timing-equaliser-not-a-real-password")

CHECK_EMAIL = {
    "verification_required": True,
    "message": "Check your email for a link to confirm your account.",
}


@app.post("/auth/register")
def register(body: AuthBody, request: Request):
    check_rate_limit(f"register-ip:{client_ip(request)}", limit=10, window_seconds=3600)
    email = body.email.strip().lower()
    if not re.fullmatch(r"[^@\s]+@[^@\s]+\.[^@\s]+", email):
        raise HTTPException(422, "Please enter a valid email address")
    password_hash = hash_password(body.password)  # always hash: same timing for every path

    with pool.connection() as conn:
        existing = conn.execute(
            "SELECT id, email_verified FROM users WHERE email = %s", (email,)
        ).fetchone()
        if existing is None:
            user = conn.execute(
                "INSERT INTO users (email, password_hash, email_verified) "
                "VALUES (%s, %s, %s) RETURNING id, token_version",
                (email, password_hash, not REQUIRE_EMAIL_VERIFICATION),
            ).fetchone()

    if not REQUIRE_EMAIL_VERIFICATION:
        # Local development: no email step, so a clear "already exists" message is fine.
        if existing is not None:
            raise HTTPException(409, "An account with this email already exists")
        return {"token": create_token(user["id"], user["token_version"]), "email": email}

    # With verification on, the answer is identical whether or not the email is taken,
    # so nobody can use this form to find out who has an account.
    if existing is None:
        send_verification(user["id"], email)
    elif not existing["email_verified"]:
        send_verification(existing["id"], email)
    else:
        send_email(
            email,
            "Someone tried to create a DocuMind account with your email",
            f"You already have an account. Sign in here: {APP_URL}/login\n\n"
            "If this wasn't you, you can ignore this email.",
        )
    return CHECK_EMAIL


@app.post("/auth/verify")
def verify_email(body: TokenBody):
    user_id = read_verify_token(body.token)
    with pool.connection() as conn:
        user = conn.execute(
            "UPDATE users SET email_verified = true WHERE id = %s "
            "RETURNING id, email, token_version",
            (user_id,),
        ).fetchone()
    if user is None:
        raise HTTPException(400, "This verification link is invalid or has expired. Request a new one.")
    # Clicking the link also signs you in.
    return {"token": create_token(user["id"], user["token_version"]), "email": user["email"]}


@app.post("/auth/resend-verification")
def resend_verification(body: EmailBody, request: Request):
    email = body.email.strip().lower()
    check_rate_limit(f"resend-ip:{client_ip(request)}", limit=5, window_seconds=900)
    check_rate_limit(f"resend-email:{email}", limit=3, window_seconds=900)
    with pool.connection() as conn:
        user = conn.execute(
            "SELECT id, email_verified FROM users WHERE email = %s", (email,)
        ).fetchone()
    if user is not None and not user["email_verified"]:
        send_verification(user["id"], email)
    return CHECK_EMAIL  # same answer either way: no account enumeration


@app.post("/auth/login")
def login(body: AuthBody, request: Request):
    email = body.email.strip().lower()
    # Two limits: per IP (one machine guessing many passwords) and per email
    # (many machines guessing one account's password).
    check_rate_limit(f"login-ip:{client_ip(request)}", limit=LOGIN_LIMIT_PER_IP_PER_MINUTE)
    check_rate_limit(f"login-email:{email}", limit=LOGIN_LIMIT_PER_EMAIL_PER_15_MIN, window_seconds=900)
    with pool.connection() as conn:
        user = conn.execute(
            "SELECT id, password_hash, email_verified, token_version FROM users WHERE email = %s",
            (email,),
        ).fetchone()
    # Same message and same timing for "no such user" and "wrong password".
    password_ok = verify_password(body.password, user["password_hash"] if user else _DUMMY_HASH)
    if user is None or not password_ok:
        raise HTTPException(401, "Wrong email or password")
    if not user["email_verified"]:
        raise HTTPException(403, "Please confirm your email first. Check your inbox for the link.")
    return {"token": create_token(user["id"], user["token_version"]), "email": email}


@app.post("/auth/logout", status_code=204)
def logout(user: dict = Depends(get_current_user)):
    """Revoke every token this user has, on every device, by bumping token_version."""
    with pool.connection() as conn:
        conn.execute("UPDATE users SET token_version = token_version + 1 WHERE id = %s", (user["id"],))
    return Response(status_code=204)


@app.get("/auth/me")
def me(user: dict = Depends(get_current_user)):
    return user


# ---------- Documents ----------


@app.post("/upload", status_code=202)
def upload(
    file: UploadFile,
    tasks: BackgroundTasks,
    user: dict = Depends(get_current_user),
):
    check_rate_limit(f"upload:{user['id']}", limit=UPLOAD_LIMIT_PER_MINUTE)
    if file.content_type != "application/pdf":
        raise HTTPException(400, "Only PDF files are supported")

    # Read at most 1 byte more than the limit, so a huge file never fills our memory.
    data = file.file.read(MAX_UPLOAD_BYTES + 1)
    if len(data) > MAX_UPLOAD_BYTES:
        raise HTTPException(413, "File is larger than 20 MB")
    if not data.startswith(b"%PDF"):
        raise HTTPException(400, "This file is not a valid PDF")
    check_daily_limit(user["id"], "upload", UPLOAD_LIMIT_PER_DAY)  # only counts valid PDFs

    with pool.connection() as conn:
        doc = conn.execute(
            "INSERT INTO documents (owner_id, filename) VALUES (%s, %s) RETURNING id",
            (user["id"], file.filename or "document.pdf"),
        ).fetchone()

    # The slow part (load, chunk, embed, insert) runs AFTER the response is sent.
    tasks.add_task(index_document, doc["id"], data)
    return {"document_id": doc["id"], "status": "processing"}


@app.get("/documents")
def list_documents(user: dict = Depends(get_current_user)):
    with pool.connection() as conn:
        return conn.execute(
            "SELECT id, filename, status, page_count, created_at FROM documents "
            "WHERE owner_id = %s ORDER BY created_at DESC",
            (user["id"],),
        ).fetchall()


@app.get("/documents/{doc_id}")
def get_document(doc_id: int, user: dict = Depends(get_current_user)):
    return get_owned_document(doc_id, user["id"])


@app.delete("/documents/{doc_id}", status_code=204)
def delete_document(doc_id: int, user: dict = Depends(get_current_user)):
    get_owned_document(doc_id, user["id"])  # 404 if not yours
    with pool.connection() as conn:
        # ON DELETE CASCADE removes its chunks, conversations and messages too.
        conn.execute("DELETE FROM documents WHERE id = %s", (doc_id,))
    return Response(status_code=204)


# ---------- Conversations ----------


@app.get("/documents/{doc_id}/conversations")
def list_conversations(doc_id: int, user: dict = Depends(get_current_user)):
    get_owned_document(doc_id, user["id"])
    with pool.connection() as conn:
        return conn.execute(
            "SELECT id, created_at FROM conversations "
            "WHERE doc_id = %s AND user_id = %s ORDER BY created_at DESC",
            (doc_id, user["id"]),
        ).fetchall()


@app.get("/conversations/{conversation_id}/messages")
def list_messages(conversation_id: int, user: dict = Depends(get_current_user)):
    with pool.connection() as conn:
        owned = conn.execute(
            "SELECT 1 FROM conversations WHERE id = %s AND user_id = %s",
            (conversation_id, user["id"]),
        ).fetchone()
        if owned is None:
            raise HTTPException(404, "Conversation not found")
        return conn.execute(
            "SELECT role, content, citations, created_at FROM messages "
            "WHERE conversation_id = %s ORDER BY id",
            (conversation_id,),
        ).fetchall()


# ---------- Ask (the RAG pipeline) ----------


@app.post("/ask")
def ask(body: AskBody, user: dict = Depends(get_current_user)):
    check_rate_limit(f"ask:{user['id']}", ASK_LIMIT_PER_MINUTE)
    doc = get_owned_document(body.document_id, user["id"])  # ownership check
    if doc["status"] != "ready":
        raise HTTPException(409, "Document is not ready yet")
    check_daily_limit(user["id"], "ask", ASK_LIMIT_PER_DAY)  # protects the LLM bill

    with pool.connection() as conn:
        if body.conversation_id:
            conv = conn.execute(
                "SELECT id FROM conversations WHERE id = %s AND user_id = %s AND doc_id = %s",
                (body.conversation_id, user["id"], doc["id"]),
            ).fetchone()
            if conv is None:
                raise HTTPException(404, "Conversation not found")
            history = conn.execute(
                "SELECT role, content FROM messages WHERE conversation_id = %s ORDER BY id",
                (conv["id"],),
            ).fetchall()
        else:
            conv = conn.execute(
                "INSERT INTO conversations (user_id, doc_id) VALUES (%s, %s) RETURNING id",
                (user["id"], doc["id"]),
            ).fetchone()
            history = []
        conn.execute(
            "INSERT INTO messages (conversation_id, role, content) VALUES (%s, 'user', %s)",
            (conv["id"], body.question),
        )

    def events():
        started = time.perf_counter()
        yield sse({"type": "meta", "conversation_id": conv["id"]})
        try:
            # 1. rewrite follow-ups  2. hybrid search top 20  3. rerank to best 5
            standalone = rewrite_query(history, body.question)
            print(f"[ask] question={body.question!r} standalone={standalone!r}")
            chunks = rerank(standalone, search(doc["id"], standalone, k=20), k=5)

            # 4. stream the answer token by token
            parts, usage = [], None
            for kind, value in stream_answer(standalone, chunks):
                if kind == "token":
                    parts.append(value)
                    yield sse({"type": "token", "text": value})
                else:
                    usage = value

            # 5. citations + save the assistant message with its numbers
            text = "".join(parts)
            citations = cited_chunks(text, chunks)
            latency_ms = int((time.perf_counter() - started) * 1000)
            tokens_in = getattr(usage, "prompt_tokens", None)
            tokens_out = getattr(usage, "completion_tokens", None)
            with pool.connection() as conn:
                conn.execute(
                    "INSERT INTO messages (conversation_id, role, content, citations, "
                    "tokens_in, tokens_out, latency_ms) "
                    "VALUES (%s, 'assistant', %s, %s, %s, %s, %s)",
                    (conv["id"], text, Jsonb(citations), tokens_in, tokens_out, latency_ms),
                )
            yield sse(
                {
                    "type": "done",
                    "citations": citations,
                    "tokens_in": tokens_in,
                    "tokens_out": tokens_out,
                    "latency_ms": latency_ms,
                }
            )
        except Exception as e:
            print(f"[ask] failed: {e}")
            yield sse({"type": "error", "message": "Something went wrong. Please try again."})

    return StreamingResponse(
        events(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )
