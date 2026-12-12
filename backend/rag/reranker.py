"""Re-ranking: look at the ~20 search results more carefully and keep the best 5.

Search is fast but rough (it compares one vector per chunk). A re-ranker reads the
question and each chunk TOGETHER, which is slower but much more accurate.

RERANKER=none   -> keep the search order
RERANKER=llm    -> ask the chat model to pick and order the most relevant chunks (free)
RERANKER=cohere -> Cohere Rerank API, a model trained only for this job (needs COHERE_API_KEY)
"""

import json
import re
import urllib.request

from config import COHERE_API_KEY, RERANKER
from rag.llm import chat

RERANK_PROMPT = """You are ranking search results for a question.
Return ONLY a JSON array with the numbers of the {k} passages most useful for
answering the question, most useful first. Example: [3, 0, 7]

Question: {question}

Passages:
{passages}"""


def rerank_llm(question: str, chunks: list[dict], k: int) -> list[dict]:
    passages = "\n\n".join(
        f"[{i}] (page {c['page']}) {c['content'][:700]}" for i, c in enumerate(chunks)
    )
    prompt = RERANK_PROMPT.format(k=k, question=question, passages=passages)
    text, _ = chat([{"role": "user", "content": prompt}])

    match = re.search(r"\[[\d,\s]*\]", text)  # find the JSON array in the reply
    if not match:
        return chunks[:k]
    order = [i for i in json.loads(match.group()) if 0 <= i < len(chunks)]
    order = list(dict.fromkeys(order))  # drop duplicates, keep order

    # If the model returned too few, fill up with the original search order.
    for i in range(len(chunks)):
        if len(order) >= k:
            break
        if i not in order:
            order.append(i)
    return [chunks[i] for i in order[:k]]


def rerank_cohere(question: str, chunks: list[dict], k: int) -> list[dict]:
    body = {
        "model": "rerank-v3.5",
        "query": question,
        "documents": [c["content"] for c in chunks],
        "top_n": k,
    }
    request = urllib.request.Request(
        "https://api.cohere.com/v2/rerank",
        data=json.dumps(body).encode(),
        headers={
            "Authorization": f"Bearer {COHERE_API_KEY}",
            "Content-Type": "application/json",
        },
    )
    with urllib.request.urlopen(request, timeout=30) as response:
        results = json.loads(response.read())["results"]
    return [chunks[r["index"]] for r in results]


def rerank(question: str, chunks: list[dict], k: int = 5, mode: str | None = None) -> list[dict]:
    mode = mode or RERANKER
    if len(chunks) <= 1 or mode == "none":
        return chunks[:k]
    try:
        if mode == "cohere" and COHERE_API_KEY:
            return rerank_cohere(question, chunks, k)
        return rerank_llm(question, chunks, k)
    except Exception as e:
        print(f"[rerank] failed, using search order: {e}")
        return chunks[:k]  # a failed re-rank should never break the answer
