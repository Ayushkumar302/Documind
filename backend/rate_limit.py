"""Sliding-window rate limiting: "at most N requests per window, per key".

Keys say who and what, e.g. "ask:5" (user 5 asking) or "login-ip:1.2.3.4".

Two backends:
- Redis (when REDIS_URL is set): shared by every server instance and survives
  restarts, so an attacker can't reset their counter by waiting for a redeploy.
- In-memory (default): fine for one local process; resets when the server restarts.

The daily caps that protect the LLM bill don't live here at all: they are counted
from real rows in Postgres (see daily limits in main.py), which can't be reset.
"""

import threading
import time
import uuid
from collections import defaultdict, deque

from fastapi import HTTPException

from config import REDIS_URL

_redis = None
if REDIS_URL:
    import redis  # only needed when Redis is configured

    _redis = redis.Redis.from_url(REDIS_URL, socket_timeout=2)

_hits: dict[str, deque] = defaultdict(deque)  # key -> times of recent requests
_lock = threading.Lock()  # routes run in parallel threads


def _too_many(limit: int, window_seconds: int) -> HTTPException:
    minutes = window_seconds // 60
    period = "minute" if minutes <= 1 else f"{minutes} minutes"
    return HTTPException(429, f"Too many requests: max {limit} per {period}. Try again shortly.")


def _check_memory(key: str, limit: int, window_seconds: int) -> None:
    now = time.monotonic()
    with _lock:
        hits = _hits[key]
        while hits and hits[0] <= now - window_seconds:
            hits.popleft()  # forget requests older than the window
        if len(hits) >= limit:
            raise _too_many(limit, window_seconds)
        hits.append(now)


def _check_redis(key: str, limit: int, window_seconds: int) -> None:
    # A sorted set per key: members are requests, scores are their timestamps.
    now = time.time()
    name = f"rl:{key}"
    pipe = _redis.pipeline()
    pipe.zremrangebyscore(name, 0, now - window_seconds)  # drop old requests
    pipe.zcard(name)  # how many are left in the window
    _, count = pipe.execute()
    if count >= limit:
        raise _too_many(limit, window_seconds)
    pipe = _redis.pipeline()
    pipe.zadd(name, {f"{now}:{uuid.uuid4().hex}": now})
    pipe.expire(name, window_seconds)  # Redis deletes idle keys by itself
    pipe.execute()


def check_rate_limit(key: str, limit: int, window_seconds: int = 60) -> None:
    """Raise 429 if `key` already made `limit` requests in the last window."""
    if _redis is not None:
        try:
            return _check_redis(key, limit, window_seconds)
        except HTTPException:
            raise
        except Exception as e:  # Redis down: fall back rather than take the site down
            print(f"[rate_limit] Redis error, using in-memory limiter: {e}")
    _check_memory(key, limit, window_seconds)
