"""Everything that talks to the LLM provider lives here."""

import time

from openai import (
    APIConnectionError,
    APITimeoutError,
    InternalServerError,
    OpenAI,
    RateLimitError,
)

from config import CHAT_MODEL, EMBED_DIMENSIONS, EMBED_MODEL, LLM_API_KEY, LLM_BASE_URL

EMBED_BATCH_SIZE = 100  # Gemini accepts up to 100 texts per request
MAX_ATTEMPTS = 5

# Errors worth retrying: they are temporary. (A 400 or 401 is our fault: retrying won't help.)
RETRYABLE = (RateLimitError, APIConnectionError, APITimeoutError, InternalServerError)

client = OpenAI(api_key=LLM_API_KEY, base_url=LLM_BASE_URL)


def with_retry(call):
    """Run call(); on a temporary error (rate limit, network, 5xx) wait and try again."""
    for attempt in range(1, MAX_ATTEMPTS + 1):
        try:
            return call()
        except RETRYABLE as e:
            if attempt == MAX_ATTEMPTS:
                raise
            wait = 15 * attempt
            print(f"[llm] {type(e).__name__}, waiting {wait}s (attempt {attempt}/{MAX_ATTEMPTS})")
            time.sleep(wait)


# ---------- Embeddings ----------


def embed_texts(texts: list[str]) -> list[list[float]]:
    """Turn a list of texts into a list of vectors, sending them in batches."""
    vectors = []
    for i in range(0, len(texts), EMBED_BATCH_SIZE):
        batch = texts[i : i + EMBED_BATCH_SIZE]
        response = with_retry(
            lambda: client.embeddings.create(
                model=EMBED_MODEL, input=batch, dimensions=EMBED_DIMENSIONS
            )
        )
        vectors.extend(item.embedding for item in response.data)
        if len(texts) > EMBED_BATCH_SIZE:
            print(f"[embed] {min(i + EMBED_BATCH_SIZE, len(texts))}/{len(texts)} done")
    return vectors


def embed_query(text: str) -> list[float]:
    return embed_texts([text])[0]


# ---------- Chat ----------


def chat(messages: list[dict], temperature: float = 0) -> tuple[str, object]:
    """One complete (non-streaming) answer. Returns (text, usage)."""
    response = with_retry(
        lambda: client.chat.completions.create(
            model=CHAT_MODEL, messages=messages, temperature=temperature
        )
    )
    return response.choices[0].message.content or "", response.usage


def chat_stream(messages: list[dict], temperature: float = 0):
    """Streaming answer. Yields ("token", text) pieces, then ("usage", usage)."""
    stream = with_retry(
        lambda: client.chat.completions.create(
            model=CHAT_MODEL,
            messages=messages,
            temperature=temperature,
            stream=True,
            stream_options={"include_usage": True},
        )
    )
    for chunk in stream:
        if chunk.choices and chunk.choices[0].delta.content:
            yield "token", chunk.choices[0].delta.content
        if chunk.usage:
            yield "usage", chunk.usage
