from io import BytesIO

from pypdf import PdfReader


def load_pdf(data: bytes) -> list[dict]:
    reader = PdfReader(BytesIO(data))
    pages = []
    for page_number, page in enumerate(reader.pages, start=1):
        text = (page.extract_text() or "").strip()
        if text:
            pages.append({"page": page_number, "text": text})
    return pages
