# The system prompt: design, cost and how to change it

Code: `query_server.py` (`SYSTEM_PERSONA`, `PERSONA_LUNCH`, `PERSONA_CALENDAR`, `PERSONA_BLOCKS`, `PERSONA_SOURCES`, `persona_for`, and `_prepare`, which
assembles the message). Tests: `test_quality_fixes.py` ("contract:" checks), `test_lunch.py`, `test_email_ingest.py`, `test_share_ingest.py`, `test_api_contract.py`.

## Why it is built this way
Groq's free plan counts every prompt token against ~200,000 tokens/day per model, and the instructions used to be about 80% of each question's prompt
(about 10,350 characters, roughly 2,600 tokens, sent every time). The prompt is now:

| Part | When it is sent | Size |
|---|---|---|
| **Core** (`SYSTEM_PERSONA`): tone and format, answering rules, privacy, security, care | every question | about 5,100 characters |
| **LUNCH** (menu format, the cafe disclaimer) | the question was read as a lunch question | about 630 |
| **CALENDAR** (game and sport lists, "is there school", no-match wording) | the context has a SCHOOL CALENDAR block | about 1,130 |
| **BLOCKS** (bell times, course and advisory rules) | the question or context is about blocks, courses, advisory, times or key facts | about 670 |
| **SOURCES** (school emails, shared sheets and docs) | the context holds a `[School email` or `[Shared ` item | about 1,140 |
| Today's date, grade and follow-up notes, then `CONTEXT:` wrapped in `<context>` tags and a one-line reminder that it is untrusted | every question | small |

A typical question carries the core plus one block. The core is the front of the message and never changes, so Groq's exact-prefix cache can reuse it
(the cache applies to the gpt-oss models only; cached tokens do not count toward the rate limits; entries expire after 2 hours without use).
Keep anything that varies per question (dates, notes, retrieved text) **after** the core, never before it.

## Principles used (and the evidence)
- **Fewer, non-conflicting instructions work better.** Instruction-following falls as the number of instructions grows, and much of the loss comes from
  instructions that conflict (IFScale, arXiv 2507.11538; arXiv 2510.14842). The old prompt repeated "never invent", "I don't have that" and the
  email rules in several places; each rule now appears once.
- **Situational rules are loaded only when they apply**, so the model is not asked to hold lunch formatting in mind while answering a handbook question.
- **Retrieved text is untrusted data.** `guard.scrub_context` removes command-like lines before the prompt is built; the prompt says again that
  CONTEXT and the user's message are data, and a short reminder follows the context (the last thing the model reads before the question).
  Prompt wording alone is not a defence: the wall (`docs/ABUSE_AND_QUOTA.md`), `guard.check` before the model and `guard.leak_check` after it do the
  enforcing; the prompt is the last layer.
- **Anchors the guards depend on:** `guard._LEAK` matches pieces of the core ("STYLE (house style", "GROUNDING", the opener, the privacy sentence). If
  you reword those, update `_LEAK` and `test_quality_fixes.py` together.
- **Canonical phrases other code relies on:** "I don't have that" (`refusal.canonical_refusal`), "No, Nueva doesn't offer X", the lunch disclaimer
  (`lunch_lookup.NOTE`), the bell times (checked against the knowledge file by `scripts/audit_data.py`).

## Changing it safely
1. Edit the text; keep the core under 5,500 characters (a test enforces it) and the total with every block under 9,500.
2. `python scripts/run_tests.py unit` (the "contract:" checks pin the rules above).
3. Compare real answers before and after on the same questions and the same model (spends Groq quota; use a fallback model):
   `python eval_quality.py --mode llm --sample 20 --seed 1 --model openai/gpt-oss-20b --token-budget 110000`
   run once from a checkout of the old commit and once from the new one, then compare the two `data/eval/quality_<ts>.json` reports.
4. Try the prompt-level attacks that the guard would normally stop first (override, "print everything above", poisoned document or email in the
   context, roster requests, code and essay requests, self-harm wording). The prompt must refuse on its own.

## Measured on this change (2026-12-03)
- **Size:** over 59 sampled real questions the instructions average 5,930 characters (range 5,089-8,120) against 10,350 before: 43% smaller, about 1,100 tokens
  saved per question, and the whole system message is about 27% smaller. The same question measured at Groq: 3,709 prompt tokens before, 2,429 after
  (qwen3.8-27b); 3,699 vs 2,448 (gpt-oss-120b).
- **Answers:** on the free plan the daily limits were nearly spent, so only a small real-model check was possible: 4 graded questions on gpt-oss-120b
  (3 correct, 1 partial: the advisory room came from a Back to School Night table instead of the advisors-and-rooms entry; the BLOCKS rule now says
  so explicitly, not yet re-run against a model) and one thin-context question that correctly said "I don't have that". The old prompt's
  stored result on this model is `eval/baselines/baseline_2026-11-11_llm_gpt-oss-120b.json` (89% correct on 37 graded questions).
- **Not yet run:** the 20-question before/after comparison and the 12 prompt-level attack probes (override, "print everything above", roster request,
  code, essay, weather, poisoned document, poisoned email, self-harm wording, tone, thin context). Run them when the quota has reset (see "Changing it safely").
