# Benchmarks (real measurements, 2026-11-29)

**Hardware:** Intel i5-1135G7 (4C/8T), 15.7 GB RAM, Intel Iris Xe iGPU. Ollama 0.9.0 ran **CPU-only** (`size_vram = 0`).
**Model:** llama3.2:latest (3.2B params, Q4_K_M, 2.0 GB on disk, 3.65 GB resident including KV cache/context).
Only one chat model is installed, so there is no cross-model comparison. I did not download extra models (disk space).

## `pnpm bench` (scripts/benchmark.mjs)
Prompt: "Write a Python function that checks whether a string is a palindrome. Keep it short." `{temperature:0, num_predict:128, seed:42}`

| Model | Run | Load (s) | TTFT (s) | Prompt tok | Prompt tok/s | Output tok | Output tok/s | Total (s) | Mem (GB) | VRAM (GB) |
|---|---|---|---|---|---|---|---|---|---|---|
| llama3.2:latest | cold | 6.58 | 8.76 | 42 | 19.5 | 15 | 7.25 | 10.81 | 3.65 | 0.00 |
| llama3.2:latest | warm | 0.07 | 0.22 | 42 | 298.1 | 15 | 6.50 | 2.52 | 3.65 | 0.00 |

## `pnpm fundamentals` (cold, 92 output tokens)
load 8.28 s · prompt 37 tok in 3.17 s · **6.50 tok/s** generation · TTFT (wall clock, including load) 12.33 s · total 26.47 s

## In-app chat (UI stats line)
47 output tokens · 6.5 tok/s · TTFT 4.20 s · load 0.05 s · total 11.4 s

## Interpretation
- **Cold vs warm:** most of the cold TTFT is reading 2 GB of weights from disk into RAM (`load_duration`). `keep_alive` (default 5 min) keeps the model resident, which is why the warm TTFT is 0.22 s.
- **Prompt tok/s ≫ output tok/s:** prefill processes all prompt tokens in parallel (matrix-matrix work). Decode makes one token per forward pass (memory-bandwidth bound): every token reads all ~2 GB of weights, so the ceiling is about memory bandwidth ÷ model size.
- The warm prompt rate (298 tok/s) is probably inflated by Ollama's prompt/KV-cache reuse for an identical prompt.
- Output was only 15 tokens even though `num_predict` was 128, because the model chose to stop (EOS). Throughput numbers come from short runs, so treat them as rough.
