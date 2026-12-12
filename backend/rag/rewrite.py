"""Query rewriting: turn a follow-up question into one that makes sense on its own.

"What is the cancellation policy?" ... "what about the fees?"
-> "What are the fees in the cancellation policy?"

Search only sees the question, not the chat, so "what about the fees?" alone
would retrieve random fee-related chunks.
"""

from rag.llm import chat

REWRITE_PROMPT = """Rewrite the user's latest question so it can be understood
without the chat history. Keep names, numbers and exact terms. If it is already
standalone, return it unchanged. Return ONLY the rewritten question.

Chat history:
{history}

Latest question: {question}"""


def rewrite_query(history: list[dict], question: str) -> str:
    if not history:
        return question  # first question: nothing to rewrite, save an LLM call
    lines = "\n".join(f"{m['role']}: {m['content'][:500]}" for m in history[-6:])
    try:
        text, _ = chat(
            [{"role": "user", "content": REWRITE_PROMPT.format(history=lines, question=question)}]
        )
        return text.strip() or question
    except Exception as e:
        print(f"[rewrite] failed, using original question: {e}")
        return question
