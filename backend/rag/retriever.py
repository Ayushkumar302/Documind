"""Find the chunks of ONE document that best match a question.

vector search  -> matches meaning   ("call off my booking" ~ "cancellation")
keyword search -> matches exact words (ids, codes, names like "INV-20431")
hybrid         -> run both, merge the two ranked lists with RRF
"""

import re

from pgvector import Vector

from config import SEARCH_MODE
from db import pool
from rag.llm import embed_query


def vector_search(conn, doc_id: int, query_vec: Vector, k: int) -> list[int]:
    # Let HNSW keep scanning until it finds k rows that pass the doc_id filter.
    conn.execute("SET LOCAL hnsw.iterative_scan = relaxed_order")
    rows = conn.execute(
        """
        SELECT id FROM chunks
        WHERE doc_id = %s
        ORDER BY embedding <=> %s
        LIMIT %s
        """,
        (doc_id, query_vec, k),
    ).fetchall()
    return [r["id"] for r in rows]


def keyword_search(conn, doc_id: int, query: str, k: int) -> list[int]:
    # plainto_tsquery joins words with AND (&). A question rarely contains ALL
    # its words in one chunk, so we swap & for | (OR) and let ranking decide.
    rows = conn.execute(
        """
        WITH q AS (
            SELECT replace(plainto_tsquery('english', %s)::text, '&', '|')::tsquery AS query
        )
        SELECT id FROM chunks, q
        WHERE doc_id = %s AND tsv @@ q.query
        ORDER BY ts_rank_cd(tsv, q.query) DESC
        LIMIT %s
        """,
        (query, doc_id, k),
    ).fetchall()
    return [r["id"] for r in rows]


# A quote only counts if it is NOT glued to a letter on the outside, so the
# apostrophes in "What's the user's name?" are not mistaken for quotes.
QUOTED = re.compile(r"(?<!\w)[\"'“‘]([^\"'“”‘’]{6,})[\"'”’](?!\w)")


def phrase_search(conn, doc_id: int, query: str, k: int) -> list[int]:
    """If the user quoted something (an error message, a clause), find chunks that
    contain that exact phrase. Plain keyword search ORs all the words together, so
    chunks that merely repeat common words like "vector" can outrank the exact match."""
    ids: list[int] = []
    for phrase in QUOTED.findall(query):
        rows = conn.execute(
            """
            SELECT id FROM chunks
            WHERE doc_id = %s AND tsv @@ phraseto_tsquery('english', %s)
            LIMIT %s
            """,
            (doc_id, phrase, k),
        ).fetchall()
        ids.extend(r["id"] for r in rows if r["id"] not in ids)
    return ids[:k]


def rrf_merge(rankings: list[list[int]], k: int = 60) -> list[int]:
    """Reciprocal Rank Fusion: every list gives each id 1 / (k + rank)."""
    scores: dict[int, float] = {}
    for ranking in rankings:
        for rank, chunk_id in enumerate(ranking, start=1):
            scores[chunk_id] = scores.get(chunk_id, 0) + 1 / (k + rank)
    return sorted(scores, key=scores.get, reverse=True)


def fetch_chunks(conn, ids: list[int]) -> list[dict]:
    """Load chunk rows and return them in the same order as ids."""
    if not ids:
        return []
    rows = conn.execute(
        "SELECT id, page, content FROM chunks WHERE id = ANY(%s)", (ids,)
    ).fetchall()
    by_id = {r["id"]: r for r in rows}
    return [by_id[i] for i in ids if i in by_id]


def search(doc_id: int, query: str, k: int = 20, mode: str | None = None) -> list[dict]:
    """Return up to k chunks ({id, page, content}), best first."""
    mode = mode or SEARCH_MODE
    query_vec = Vector(embed_query(query))
    with pool.connection() as conn:
        vector_ids = vector_search(conn, doc_id, query_vec, k)
        if mode == "vector":
            ids = vector_ids
        else:
            keyword_ids = keyword_search(conn, doc_id, query, k)
            ids = rrf_merge([vector_ids, keyword_ids])[:k]
            # Exact quoted phrases go first: the user told us exactly what to look for.
            exact_ids = phrase_search(conn, doc_id, query, k)
            ids = (exact_ids + [i for i in ids if i not in exact_ids])[:k]
        return fetch_chunks(conn, ids)
