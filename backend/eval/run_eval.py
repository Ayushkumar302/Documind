"""Run the golden set against the RAG pipeline and print a report.

Usage (from the backend folder, venv active):
    python -m eval.run_eval --doc-id 1 --search vector --rerank none --label "baseline"
    python -m eval.run_eval --doc-id 1 --search hybrid --rerank llm  --label "hybrid + rerank"

Metrics
- hit rate@5   : did at least one expected page appear in the 5 chunks sent to the LLM?
- accuracy     : does the answer contain the expected fact? (LLM judge)
- faithfulness : is every claim in the answer supported by the chunks? (LLM judge)
- latency      : retrieval + generation time per question (p50 / p95)
"""

import argparse
import json
import re
import statistics
import time
from datetime import date
from pathlib import Path

from db import pool
from rag.generate import NOT_FOUND, answer
from rag.llm import chat
from rag.reranker import rerank
from rag.retriever import search

EVAL_DIR = Path(__file__).parent

JUDGE_PROMPT = """You are grading an answer produced by a document Q&A system.

Question: {question}
Expected answer (the key fact): {expected}
System answer: {answer}

Context the system was given:
{context}

Grade two things:
- correct: true if the system answer contains the key fact of the expected answer
  (wording may differ; extra correct detail is fine), otherwise false.
- faithful: true if every claim in the system answer is supported by the context
  above, otherwise false. An answer saying it couldn't find the information is faithful.

Return ONLY JSON like {{"correct": true, "faithful": true}}"""


def judge(question: str, expected: str, system_answer: str, chunks: list[dict]) -> dict:
    context = "\n\n".join(f"[page {c['page']}] {c['content']}" for c in chunks)
    text, _ = chat(
        [
            {
                "role": "user",
                "content": JUDGE_PROMPT.format(
                    question=question, expected=expected, answer=system_answer, context=context
                ),
            }
        ]
    )
    match = re.search(r"\{.*\}", text, flags=re.DOTALL)
    try:
        result = json.loads(match.group()) if match else {}
    except json.JSONDecodeError:
        result = {}
    return {"correct": bool(result.get("correct")), "faithful": bool(result.get("faithful"))}


def percentile(values: list[float], p: float) -> float:
    values = sorted(values)
    index = min(len(values) - 1, round(p / 100 * (len(values) - 1)))
    return values[index]


def run(doc_id: int, search_mode: str, rerank_mode: str, limit: int | None) -> dict:
    golden = json.loads((EVAL_DIR / "golden.json").read_text(encoding="utf-8"))
    questions = golden["questions"][:limit] if limit else golden["questions"]

    results = []
    for q in questions:
        started = time.perf_counter()
        candidates = search(doc_id, q["question"], k=20, mode=search_mode)
        top = rerank(q["question"], candidates, k=5, mode=rerank_mode)
        text, usage = answer(q["question"], top)
        latency = time.perf_counter() - started

        retrieved_pages = [c["page"] for c in top]
        if q["type"] == "not_in_doc":
            hit = None  # nothing to retrieve
            # normalise curly apostrophes: "couldn’t" == "couldn't"
            correct = NOT_FOUND.lower()[:20] in text.lower().replace("’", "'")
            faithful = True
        else:
            hit = any(p in retrieved_pages for p in q["expected_pages"])
            grade = judge(q["question"], q["expected_answer"], text, top)
            correct, faithful = grade["correct"], grade["faithful"]

        results.append(
            {
                "id": q["id"],
                "question": q["question"],
                "type": q["type"],
                "expected_pages": q["expected_pages"],
                "retrieved_pages": retrieved_pages,
                "hit": hit,
                "correct": correct,
                "faithful": faithful,
                "latency_s": round(latency, 2),
                "tokens_in": getattr(usage, "prompt_tokens", None),
                "tokens_out": getattr(usage, "completion_tokens", None),
                "answer": text,
            }
        )
        mark = "✓" if correct else "✗"
        print(f"{mark} [{q['id']:>2}] hit={hit} faithful={faithful} {latency:.1f}s  {q['question'][:70]}")

    answerable = [r for r in results if r["hit"] is not None]
    latencies = [r["latency_s"] for r in results]
    tokens_in = [r["tokens_in"] for r in results if r["tokens_in"]]
    tokens_out = [r["tokens_out"] for r in results if r["tokens_out"]]
    return {
        "questions": len(results),
        "hit_rate_at_5": sum(r["hit"] for r in answerable) / max(len(answerable), 1),
        "accuracy": sum(r["correct"] for r in results) / len(results),
        "faithfulness": sum(r["faithful"] for r in results) / len(results),
        "not_found_correct": sum(r["correct"] for r in results if r["hit"] is None),
        "not_found_total": sum(1 for r in results if r["hit"] is None),
        "p50_s": percentile(latencies, 50),
        "p95_s": percentile(latencies, 95),
        "avg_tokens_in": round(statistics.mean(tokens_in)) if tokens_in else None,
        "avg_tokens_out": round(statistics.mean(tokens_out)) if tokens_out else None,
        "results": results,
    }


def main():
    parser = argparse.ArgumentParser(description="Evaluate the DocuMind RAG pipeline")
    parser.add_argument("--doc-id", type=int, required=True, help="id of the indexed golden PDF")
    parser.add_argument("--search", choices=["vector", "hybrid"], default="hybrid")
    parser.add_argument("--rerank", choices=["none", "llm", "cohere"], default="llm")
    parser.add_argument("--limit", type=int, help="only run the first N questions")
    parser.add_argument("--label", default=None, help="name for this configuration")
    args = parser.parse_args()

    label = args.label or f"{args.search} search, rerank={args.rerank}"
    pool.open(wait=True)
    try:
        report = run(args.doc_id, args.search, args.rerank, args.limit)
    finally:
        pool.close()

    print(f"\n=== {label} ===")
    print(f"questions      {report['questions']}")
    print(f"hit rate@5     {report['hit_rate_at_5']:.0%}")
    print(f"accuracy       {report['accuracy']:.0%}")
    print(f"faithfulness   {report['faithfulness']:.0%}")
    print(f"'not found'    {report['not_found_correct']}/{report['not_found_total']}")
    print(f"latency p50    {report['p50_s']:.1f}s   p95 {report['p95_s']:.1f}s")
    print(f"avg tokens     in {report['avg_tokens_in']}  out {report['avg_tokens_out']}")

    # Save full details (every answer) and append one row to results.md
    runs_dir = EVAL_DIR / "runs"
    runs_dir.mkdir(exist_ok=True)
    slug = re.sub(r"[^a-z0-9]+", "-", label.lower()).strip("-")
    (runs_dir / f"{slug}.json").write_text(json.dumps(report, indent=2), encoding="utf-8")

    results_md = EVAL_DIR / "results.md"
    if not results_md.exists() or not results_md.read_text(encoding="utf-8").strip():
        results_md.write_text(
            "# Evaluation results\n\n"
            "| Date | Configuration | Questions | Hit rate@5 | Accuracy | Faithfulness "
            "| p50 latency | p95 latency |\n"
            "|---|---|---|---|---|---|---|---|\n",
            encoding="utf-8",
        )
    with results_md.open("a", encoding="utf-8") as f:
        f.write(
            f"| {date.today()} | {label} | {report['questions']} "
            f"| {report['hit_rate_at_5']:.0%} | {report['accuracy']:.0%} "
            f"| {report['faithfulness']:.0%} | {report['p50_s']:.1f}s | {report['p95_s']:.1f}s |\n"
        )
    print(f"\nSaved eval/runs/{slug}.json and appended a row to eval/results.md")


if __name__ == "__main__":
    main()
