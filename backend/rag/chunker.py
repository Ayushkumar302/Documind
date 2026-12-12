from config import CHUNKER


def chunk_text(text: str, size: int = 1200, overlap: int = 200) -> list[str]:
    """Split text into fixed-size pieces. size/overlap are in characters (~4 chars per token)."""
    if overlap >= size:
        raise ValueError("overlap must be smaller than size")

    chunks, start = [], 0
    while start < len(text):
        end = start + size
        chunks.append(text[start:end])
        if end >= len(text):
            break
        start = end - overlap
    return chunks


SEPARATORS = ["\n\n", "\n", ". ", " "]


def split_recursive(text: str, size: int = 1200, separators=SEPARATORS) -> list[str]:
    """Split on the biggest separator first (paragraphs), then smaller ones,
    so chunks end at natural boundaries instead of in the middle of a word."""
    if len(text) <= size:
        return [text]
    if not separators:
        return chunk_text(text, size, overlap=0)  # no separator left: hard cut

    sep, rest = separators[0], separators[1:]
    pieces = text.split(sep)
    chunks, current = [], ""
    for piece in pieces:
        candidate = current + sep + piece if current else piece
        if len(candidate) <= size:
            current = candidate  # still fits: keep growing this chunk
            continue
        if current:
            chunks.append(current)
        if len(piece) > size:
            chunks.extend(split_recursive(piece, size, rest))  # too big: go finer
            current = ""
        else:
            current = piece
    if current:
        chunks.append(current)
    return chunks


def chunk_text_recursive(text: str, size: int = 1200, overlap: int = 200) -> list[str]:
    """Recursive split, then prepend the tail of the previous chunk as overlap."""
    parts = split_recursive(text, size - overlap)
    chunks = []
    for i, part in enumerate(parts):
        if i > 0:
            tail = parts[i - 1][-overlap:]
            tail = tail[tail.find(" ") + 1 :]  # start the overlap at a whole word
            part = tail + " " + part
        chunks.append(part)
    return chunks


def chunk_pages(pages: list[dict], size: int = 1200, overlap: int = 200) -> list[dict]:
    """Chunk every page separately so each chunk keeps its page number (for citations)."""
    splitter = chunk_text_recursive if CHUNKER == "recursive" else chunk_text
    chunks = []
    for page in pages:
        for piece in splitter(page["text"], size, overlap):
            chunks.append({"page": page["page"], "content": piece})
    return chunks
