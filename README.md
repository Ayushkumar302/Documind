# DocuMind: chat with your PDFs, with page citations

> **Live demo:** _add your Vercel link here after deploying_

Finding answers in long PDFs is slow. DocuMind lets you upload a PDF and ask questions about it. Answers stream in word by word and cite the exact pages they come from. If the answer isn't in the document, it says so instead of making something up.

**RAG pipeline:** pgvector hybrid search (vector + full-text, merged with Reciprocal Rank Fusion), exact-phrase matching, optional LLM / Cohere re-ranking, follow-up question rewriting, streaming answers over SSE, and an automated evaluation suite.

## Architecture

```
Next.js (upload UI + chat UI, streaming)
   |  REST + Server-Sent Events, JWT auth
FastAPI (Python)
   /upload -> background task: extract text -> chunk -> embed (batched) -> Postgres + pgvector
   /ask    -> rewrite follow-up -> hybrid search (vector top 20 + keyword top 20, RRF, exact phrases first)
              -> top 5 (optional re-rank) -> LLM (stream=True) -> tokens + [page N] citations
   eval/   -> golden set -> hit rate@5, accuracy, faithfulness, latency
Postgres + pgvector (users, documents, chunks with VECTOR + tsvector, conversations, messages)
```

## Tech stack

| Layer | Choice | Why |
|---|---|---|
| Frontend | Next.js 16 + TypeScript + Tailwind | Streaming chat UI; deploys free on Vercel |
| Backend | FastAPI (Python 3.12) | Typed request validation, dependency injection, `StreamingResponse` for SSE |
| Database | Postgres + pgvector (HNSW) | Vectors, keyword search and relational data (users, ownership) in one database |
| Keyword search | Postgres full-text search (`tsvector` + GIN) | Catches exact terms (ids, codes, names) that embeddings miss |
| LLM + embeddings | Gemini via the OpenAI-compatible API | Free tier; switching provider only means changing 3 env variables |
| Re-ranker (optional) | LLM re-ranking or Cohere Rerank | Reads question + chunk together; off by default because hybrid search already scored 100% on the eval |
| Auth | JWT + bcrypt | Per-user document isolation, enforced in every SQL query |
| Deploy | Vercel + Render + Neon | All have free tiers |

## How to run locally

You need Docker, Python 3.12+, Node 20+ and a free Gemini API key.

```bash
docker compose up -d                                    # Postgres + pgvector
cd backend && python -m venv venv && venv/Scripts/activate   # (macOS/Linux: source venv/bin/activate)
pip install -r requirements.txt
cp .env.example .env                                    # then add your LLM_API_KEY and JWT_SECRET
uvicorn main:app --reload --port 8800                   # tables are created on startup
cd ../frontend && npm install && npm run dev            # http://localhost:3000
```

## Evaluation

The golden set (`backend/eval/golden.json`) has 40 questions about a 256-page technical PDF. 35 are answerable, spread across the whole document, including exact-term questions. 5 are deliberately unanswerable. Run it with `python -m eval.run_eval --doc-id <id> --search hybrid --rerank none`.

Results on the 40-question golden set (35 answerable + 5 not in the document):

| Configuration | Hit rate@5 | Answer accuracy | Faithfulness | "Not found" correct | p50 latency |
|---|---|---|---|---|---|
| Baseline: vector search only | 97% | 95% | 100% | 5/5 | 3.0 s |
| **+ hybrid search** (vector + keyword with RRF + exact-phrase match) | **100%** | **100%** | 100% | 5/5 | 2.5 s |

What the numbers taught me:
- **Pure vector search misses exact strings.** The question that pastes an error message (`'operator does not exist: vector <=> double precision[]'`) failed with vector search, and at first with hybrid search too: ORing all the keywords let pages that just repeat "vector" outrank the exact match. Searching quoted text as an exact phrase (`phraseto_tsquery`) fixed it.
- **Check failures by hand before trusting the metric.** One "retrieval miss" was a correct answer from another page that also covered the topic. The golden label was incomplete, not the system.
- **Re-ranking is built (`RERANKER=llm` or `cohere`) but off by default.** Hybrid search already reaches 100% on this set, and re-ranking adds one LLM call per question (cost, latency, free-tier quota). A harder golden set is needed to measure its value.
- Latency is measured on Gemini's free tier, where p95 is dominated by rate-limit retry waits, so p50 is the meaningful number. Full per-question answers are saved to `backend/eval/runs/`.

## API

| Method + path | Auth | Purpose |
|---|---|---|
| `POST /auth/register`, `POST /auth/login` | No | Returns a JWT |
| `POST /upload` | Yes | PDF upload, returns immediately with `processing`; indexing runs in the background |
| `GET /documents`, `GET /documents/{id}`, `DELETE /documents/{id}` | Yes | Only the caller's documents (others get 404) |
| `POST /ask` | Yes | SSE stream: `meta`, then `token` events, then `done` with citations, tokens and latency. 20/min per user |
| `GET /documents/{id}/conversations`, `GET /conversations/{id}/messages` | Yes | Restore chat history |

## Limitations and what I'd improve next

- **Scanned PDFs** have no text layer. They're marked `failed`; the fix would be OCR (Tesseract or a vision model).
- **Tables** extract as jumbled text. `pdfplumber` table extraction or converting tables to Markdown would help.
- **Free-tier embedding limits** (~100 chunks/minute), so a 250-page PDF takes about 7 minutes to index.
- **Rate limiting is in memory** (per process). With several servers it should live in Redis.
- Next: parent-document retrieval, a semantic cache for repeated questions, Langfuse tracing, a dedicated cross-encoder re-ranker.
