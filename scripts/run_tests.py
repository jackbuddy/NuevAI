"""One entry point for the Python tests, in two tiers (the CI workflows call this):

    python scripts/run_tests.py unit     # FAST (~1 min), fully offline: no credentials, no network, no database. Runs on every push and pull request.
    python scripts/run_tests.py slow     # SLOWER: subsystem / end-to-end checks that read the live index (Supabase, read-only) or the deployed site.
                                          # Run nightly in CI; needs SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY (steps that need them say so and skip).
    python scripts/run_tests.py all      # both
    python scripts/run_tests.py check    # only verify that every test_*.py is assigned to a tier (a new test cannot be forgotten)

Each test file is a stand-alone script (they share a PASS/FAIL print style, not a framework); a file passes when it exits 0. Files run one at
a time, each in its own process, so no module state leaks between them. Add a new test file to a tier below; `check` (and CI) fails if you forget.
"""
import glob
import os
import subprocess
import sys
import time

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

UNIT = [
    "test_units_core.py",          # cache, qnorm, sanitize, analytics ingestion/trim, freshness, grade helpers
    "test_grounding.py",           # phone numbers, emails and [placeholders] in an answer must come from the retrieved context
    "test_groq_usage.py",          # Groq free-plan tracking: header/429 parsing, rolling 24h picture
    "test_token_breakdown.py",    # per-question token breakdown (prompt split, reasoning, wasted retries)
    "test_watch.py",               # watch list scoring and per-browser drill-down
    "test_strikes.py",             # browser wall (strikes, pauses, bans), attack classification, reserved capacity
    "test_format_lint.py",         # the answer-style linter, rule by rule and at its boundaries
    "test_event_properties.py",    # random-schedule invariants of the event merge (fixed seed)
    "test_calendar_merge.py",      # one row per event: feed / sheet / email copies, wording variants
    "test_lunchline.py",           # the lunch line answer: matching, parsing, cache, failures
    "test_api_contract.py",        # the HTTP API in process: validation, adversarial input, rate limits, metrics auth, SSE, lunch line end to end
    "test_direct_answers.py",
    "test_sports.py",
    "test_pipeline_fixes.py",
    "test_email_ingest.py",
    "test_share_ingest.py",
    "test_lunch.py",
    "test_lunch_site.py",          # lunch discovery from the cafe site's widget (real response fixture), Pre-K ignored, iCal fallback, soft failures
    "test_insights.py",
    "test_flagged.py",
    "test_data_coverage.py",
    "test_quality_fixes.py",
    "test_calendar.py",
]
# (name, command) pairs that need the live index or the deployed site
SLOW = [
    ("test_resilience.py", ["test_resilience.py"]),                        # failure drills: real retrieval, faked model
    ("test_llm_failures.py", ["test_llm_failures.py"]),                    # 401/403/5xx from the model degrade to a retrieved answer
    ("eval_retrieval.py", ["eval_retrieval.py"]),                          # does the right fact reach the model (live index, read-only)
    ("eval_quality.py --mode retrieval", ["eval_quality.py", "--mode", "retrieval"]),
]
NEEDS_DB = {"test_resilience.py", "test_llm_failures.py", "eval_retrieval.py", "eval_quality.py --mode retrieval"}
ENV = {**os.environ, "ANALYTICS_DISABLED": "1", "WARMUP_DISABLED": "1", "ANSWER_L2_DISABLED": "1", "GROQ_API_KEY": os.environ.get("GROQ_API_KEY", "ci-offline-dummy")}


def unassigned() -> list[str]:
    known = set(UNIT) | {c[0] for _, c in SLOW}
    return sorted(os.path.basename(f) for f in glob.glob(os.path.join(ROOT, "test_*.py")) if os.path.basename(f) not in known)


def run(label: str, argv: list[str], skip_reason: str = "") -> bool:
    if skip_reason:
        print(f"SKIP  {label}: {skip_reason}", flush=True)
        return True
    t = time.time()
    p = subprocess.run([sys.executable, *argv], cwd=ROOT, env=ENV, capture_output=True, text=True)
    ok = p.returncode == 0
    print(f"{'PASS' if ok else 'FAIL'}  {label}  ({time.time() - t:.0f}s)", flush=True)
    if not ok:
        print("\n".join((p.stdout + p.stderr).strip().splitlines()[-25:]), flush=True)
    return ok


def main() -> int:
    tier = sys.argv[1] if len(sys.argv) > 1 else "unit"
    if tier not in ("unit", "slow", "all", "check"):
        print(__doc__)
        return 2
    missing = unassigned()
    if missing:
        print(f"FAIL  test files not assigned to a tier in scripts/run_tests.py: {missing}")
        return 1
    if tier == "check":
        print("ok: every test_*.py is assigned to a tier")
        return 0
    have_db = bool(os.getenv("SUPABASE_URL") and os.getenv("SUPABASE_SERVICE_ROLE_KEY")) or os.path.exists(os.path.join(ROOT, ".env"))
    results = []
    if tier in ("unit", "all"):
        results += [run(f, [f]) for f in UNIT]
    if tier in ("slow", "all"):
        results += [run(label, argv, "" if (have_db or label not in NEEDS_DB) else "no Supabase credentials") for label, argv in SLOW]
    bad = results.count(False)
    print(f"\n{len(results) - bad}/{len(results)} test files passed" + (f", {bad} FAILED" if bad else ""))
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main())
