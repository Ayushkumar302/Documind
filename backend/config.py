"""All settings in one place, read from environment variables (.env locally).

Unsafe settings stop the app at startup on purpose: a server that refuses to start
is much better than one that runs with a guessable secret.
"""

import os

from dotenv import load_dotenv

load_dotenv()


def _flag(name: str, default: bool) -> bool:
    return os.getenv(name, str(default)).strip().lower() in ("1", "true", "yes", "on")


# Database
DATABASE_URL = os.getenv("DATABASE_URL")

# LLM provider (any OpenAI-compatible API: Gemini, OpenAI, Ollama...)
LLM_API_KEY = os.getenv("LLM_API_KEY")
LLM_BASE_URL = os.getenv("LLM_BASE_URL")
CHAT_MODEL = os.getenv("CHAT_MODEL", "gemini-3.1-flash-lite")
EMBED_MODEL = os.getenv("EMBED_MODEL", "gemini-embedding-001")
EMBED_DIMENSIONS = 1536  # must match VECTOR(1536) in schema.sql

# Retrieval pipeline switches (change them to compare configurations in the eval)
CHUNKER = os.getenv("CHUNKER", "fixed")  # fixed | recursive
SEARCH_MODE = os.getenv("SEARCH_MODE", "hybrid")  # vector | hybrid
RERANKER = os.getenv("RERANKER", "none")  # none | llm | cohere (eval: hybrid alone already hits 100%)
COHERE_API_KEY = os.getenv("COHERE_API_KEY")

# ---------- Auth ----------
# No default on purpose. The old fallback string was in the public repo, so anyone
# could have signed their own tokens if a deploy forgot to set the variable.
JWT_SECRET = os.getenv("JWT_SECRET", "")
if len(JWT_SECRET) < 32:
    raise RuntimeError(
        "JWT_SECRET must be set to a random string of at least 32 characters. "
        'Generate one with: python -c "import secrets; print(secrets.token_urlsafe(48))"'
    )
JWT_EXPIRE_DAYS = 7

# Email verification: new accounts must click a link before they can sign in.
# The link is emailed with Resend (https://resend.com) when RESEND_API_KEY is set;
# without a key (local development) it is printed in the server log instead.
REQUIRE_EMAIL_VERIFICATION = _flag("REQUIRE_EMAIL_VERIFICATION", False)
RESEND_API_KEY = os.getenv("RESEND_API_KEY")
EMAIL_FROM = os.getenv("EMAIL_FROM", "DocuMind <onboarding@resend.dev>")
APP_URL = os.getenv("APP_URL", "http://localhost:3000").rstrip("/")  # frontend, for links in emails

# ---------- Limits ----------
MAX_UPLOAD_BYTES = 20 * 1024 * 1024  # 20 MB
ASK_LIMIT_PER_MINUTE = 20
UPLOAD_LIMIT_PER_MINUTE = 10
# Daily caps are counted in Postgres, so a server restart can't reset them.
ASK_LIMIT_PER_DAY = int(os.getenv("ASK_LIMIT_PER_DAY", "200"))
UPLOAD_LIMIT_PER_DAY = int(os.getenv("UPLOAD_LIMIT_PER_DAY", "20"))
# Login: per IP (stops one machine guessing many passwords) and per email
# (stops many machines guessing one account's password).
LOGIN_LIMIT_PER_IP_PER_MINUTE = 10
LOGIN_LIMIT_PER_EMAIL_PER_15_MIN = 10

# Optional Redis for the per-minute limiters: shared by all server instances and
# kept across restarts. Without it, counters live in this process's memory.
REDIS_URL = os.getenv("REDIS_URL")

# Comma-separated list of frontend URLs allowed to call this API (CORS)
CORS_ORIGINS = [
    o.strip().rstrip("/")
    for o in os.getenv("CORS_ORIGINS", "http://localhost:3000").split(",")
    if o.strip()
]
if "*" in CORS_ORIGINS:
    raise RuntimeError(
        "CORS_ORIGINS must list exact frontend URLs, not '*'. "
        "A wildcard lets any website call this API from a signed-in user's browser."
    )
