"""Register / login with bcrypt-hashed passwords and JWT tokens.

Token revocation: every user row has a `token_version`. Each token carries the
version it was created with ("ver"). Logging out bumps the version, which makes
every token issued before that moment invalid on all devices.
"""

import time

import bcrypt
import jwt
from fastapi import Depends, HTTPException
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer

from config import JWT_EXPIRE_DAYS, JWT_SECRET
from db import pool

bearer = HTTPBearer(auto_error=False)  # reads "Authorization: Bearer <token>"

VERIFY_EXPIRE_HOURS = 24


def hash_password(password: str) -> str:
    return bcrypt.hashpw(password.encode(), bcrypt.gensalt()).decode()


def verify_password(password: str, password_hash: str) -> bool:
    return bcrypt.checkpw(password.encode(), password_hash.encode())


def create_token(user_id: int, token_version: int) -> str:
    payload = {
        "sub": str(user_id),  # "subject": who this token belongs to
        "ver": token_version,  # must still match the user's row, or the token is revoked
        "typ": "session",
        "exp": int(time.time()) + JWT_EXPIRE_DAYS * 24 * 3600,  # expiry time
    }
    return jwt.encode(payload, JWT_SECRET, algorithm="HS256")


def create_verify_token(user_id: int) -> str:
    """Short-lived token for the email-verification link. Its "typ" means it can't
    be used as a session token, and a session token can't verify an email."""
    payload = {
        "sub": str(user_id),
        "typ": "verify",
        "exp": int(time.time()) + VERIFY_EXPIRE_HOURS * 3600,
    }
    return jwt.encode(payload, JWT_SECRET, algorithm="HS256")


def read_verify_token(token: str) -> int:
    try:
        payload = jwt.decode(token, JWT_SECRET, algorithms=["HS256"])
        if payload.get("typ") != "verify":
            raise ValueError("wrong token type")
        return int(payload["sub"])
    except (jwt.PyJWTError, KeyError, ValueError):
        raise HTTPException(400, "This verification link is invalid or has expired. Request a new one.")


def get_current_user(
    creds: HTTPAuthorizationCredentials | None = Depends(bearer),
) -> dict:
    """FastAPI dependency: turns the JWT in the request into the user row, or 401."""
    if creds is None:
        raise HTTPException(401, "Not logged in")
    try:
        payload = jwt.decode(creds.credentials, JWT_SECRET, algorithms=["HS256"])
        if payload.get("typ") != "session":
            raise ValueError("not a session token")
        user_id = int(payload["sub"])
        token_version = int(payload["ver"])
    except (jwt.PyJWTError, KeyError, ValueError, TypeError):
        raise HTTPException(401, "Invalid or expired token")

    with pool.connection() as conn:
        user = conn.execute(
            "SELECT id, email, token_version FROM users WHERE id = %s", (user_id,)
        ).fetchone()
    if user is None or user["token_version"] != token_version:
        raise HTTPException(401, "Session has ended. Please sign in again.")
    return {"id": user["id"], "email": user["email"]}
