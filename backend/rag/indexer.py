from pgvector import Vector

from db import pool
from rag.chunker import chunk_pages
from rag.llm import embed_texts
from rag.loader import load_pdf


def index_document(doc_id: int, data: bytes) -> None:
    """PDF bytes -> pages -> chunks -> embeddings -> rows in the chunks table.
    Runs as a background task after /upload has already answered."""
    try:
        pages = load_pdf(data)
        if not pages:
            raise ValueError("No text found in PDF (scanned PDFs need OCR)")

        chunks = chunk_pages(pages)
        vectors = embed_texts([c["content"] for c in chunks])

        rows = [
            (doc_id, c["page"], c["content"], Vector(v))
            for c, v in zip(chunks, vectors)
        ]

        # One transaction: either all chunks + status 'ready', or nothing.
        with pool.connection() as conn:
            conn.execute("DELETE FROM chunks WHERE doc_id = %s", (doc_id,))
            with conn.cursor() as cur:
                cur.executemany(
                    "INSERT INTO chunks (doc_id, page, content, embedding) "
                    "VALUES (%s, %s, %s, %s)",
                    rows,
                )
            conn.execute(
                "UPDATE documents SET status = 'ready', page_count = %s WHERE id = %s",
                (len(pages), doc_id),
            )
        print(f"[indexer] doc {doc_id}: {len(pages)} pages, {len(chunks)} chunks")

    except Exception as e:
        print(f"[indexer] doc {doc_id} FAILED: {e}")
        with pool.connection() as conn:
            conn.execute(
                "UPDATE documents SET status = 'failed' WHERE id = %s", (doc_id,)
            )
