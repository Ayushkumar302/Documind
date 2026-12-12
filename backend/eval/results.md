# Evaluation results

| Date | Configuration | Questions | Hit rate@5 | Accuracy | Faithfulness | p50 latency | p95 latency |
|---|---|---|---|---|---|---|---|
| 2026-12-05 | Baseline: vector search only | 40 | 97% | 95% | 100% | 3.0s | 19.9s |
| 2026-12-05 | + hybrid search (vector + keyword + exact phrase) | 40 | 100% | 100% | 100% | 2.5s | 4.1s |
