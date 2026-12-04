# Abuse protection, quota and the Groq limit

Spec and operating notes for the "wall" (`strikes.py`), the token ledger (`quota.py`), Groq limit tracking (`groq_usage.py`) and the Insights
Watch list (`watch.py`). The README links here; behaviour below was checked against the code on 2026-12-03. Tests: `test_strikes.py`,
`test_watch.py`, `test_groq_usage.py`, and the wall/quota cases in `test_api_contract.py`.

## Why this exists
Nueva AI runs on Groq's **free plan** (about 200,000 tokens/day per model, 8,000/min, 1,000 requests/day; organisation wide, rolling 24 h) and there
are no accounts. A few heavy or hostile browsers can use the whole day's quota and leave everyone else with degraded answers. Policy chosen by the
owner: ordinary or silly questions are fine; clear attacks are warned, then paused, then banned; and the last slice of capacity is kept for light users.

## Who is "a browser"
There is no login. A browser is its `anon_id` (random, in localStorage), shown to the owner only as a 10-hex short id (`strikes.short_id`).
A visitor can clear storage to get a new id, so a second layer keys on a salted hash of the network address (below). Neither is strong identity; the
design goal is to make abuse tedious, not impossible.

## Request order (`/api/chat`, `/api/chat/stream`)
1. Per-visitor and global rate limit (`RATE_PER_USER_PER_MIN` 20, `RATE_GLOBAL_PER_MIN` 150) -> HTTP 429.
2. **Wall** (`query_server._wall`): exempt -> skip. Banned -> HTTP 403 with the ban text. Paused -> HTTP 429 with the pause text. A pending owner
   message is delivered once, as the reply to this message (the question is not answered; the reply says so). Otherwise `guard.attack_category`
   decides whether this question earns a strike. Any internal error **fails open** (the visitor is served).
3. Caches, retrieval, model chain (see README "Defaults"). If the browser is held by the quota (below) the model is skipped and the visitor gets the
   degraded facts-and-links answer with an explanatory first line.

Lunch, calendar, links and cached answers are not blocked by a pause or ban of *chat*; those endpoints do not call the wall.

## What earns a strike
Only unmistakable attacks (`guard.attack_category`): explicit override/extraction wording (a strict subset, `guard.STRONG_INJECTION`), harmful
requests and threats as classified by `guard.check`. Points: injection 1, harmful 1, threat 2, owner-added 1.
**Never struck:** curiosity ("what is your prompt"), role-play or style requests ("from now on answer in Spanish"), homework, privacy questions,
self-harm wording (a care case, shown in Insights, never scored), and silly questions. When adding a pattern, add a positive and a negative case to
`test_strikes.py`; false positives punish students, so prefer missing an attack to striking a joke.

## Ladder (defaults, `strikes.LADDER`)
| Points | Action |
|---|---|
| 1 | warning (shown instead of the answer) |
| 2 | pause 1 hour |
| 3 | pause 24 hours |
| 4+ | ban (never expires; the owner can forgive) |

Points decay after 30 days (`DECAY_S`). The same request repeated within 60 s counts once (`SAME_STRIKE_S`), so a double-click is not two strikes.
**Address layer:** a fresh browser on an address that already has an active pause/ban starts with one probation point. An address is paused for 24 h only
when 3 distinct browsers on it were sanctioned within 24 h (shared school Wi-Fi: one bad actor does not lock the building).

## Owner actions (Insights > Users, or Watch list > a browser)
The **Users** tab lists every browser that asked something in the range (not only suspicious ones): search by name, note, id or last question; filter
by paused/banned, needs a look, named, flagged, trusted, active in the last hour; sort by last seen, questions, tokens, strikes or watch score. A paused
browser has an **Unpause** button right in the list. Names are owner-only labels (stored in the `admin_flag` event, latest wins) and also show on the
Watch list and Overview.

`POST /api/metrics/watch/wall` (needs `METRICS_TOKEN`), actions:
| Action | Effect |
|---|---|
| `message` | queue a message with no strike; shown once as the reply to the browser's next message |
| `strike` | one ladder step (warn, pause, ban), optional custom text |
| `unstrike` | undo the latest strike and lift the pause or ban it caused |
| `timeout` | pause for `minutes` (15 min to 90 days; the UI offers 15 min, 1 h, 6 h, 24 h, 7 d, 30 d) |
| `ban` | block until lifted |
| `lift` | unpause or unban now; strikes are kept, so the next attack climbs from where it was. Also clears the address-layer pause for that browser's address |
| `forgive` | clear all strikes, pause, ban and any pending message |
| `trust` / `untrust` | a trusted browser is never struck, paused, banned or held by reserved capacity (for the owner's own devices and known testers) |

Custom text is capped at 300 characters. The Watch list shows "waiting" until a message is delivered and "last seen" if a blocked browser keeps trying.
A browser held only because other browsers on its network address were sanctioned is shown as paused "because of its network address"; Lift releases it.
The detail page keeps a timeline of everything the wall and the owner did to the browser, newest first, with the question that earned each strike.

## State and persistence
State is **event-sourced** in `analytics_events` under the system id: `wall_strike`, `wall_manual` (ban, timeout, forgive, message, ack), `wall_blocked`.
On boot a background thread (`_wall_boot`) replays the last 90 days into memory; until it finishes the wall behaves as empty (fails open). Memory
holds the working copy, so a Render restart or free-plan sleep loses nothing, but events recorded between the last flush (5 s) and a crash are lost.
Disabling analytics (`ANALYTICS_DISABLED=1`, tests only) disables persistence.

## Trusting the client address
The Next.js proxy (`lib/backend.ts: clientIpHeaders`) forwards `x-client-ip` and, if `PROXY_KEY` is set on **both** Vercel and Render, `x-proxy-key`.
The backend trusts `x-client-ip` only when the key matches. A request that has `x-client-ua` (it came through the proxy) but no valid `x-client-ip`
gets **no address layer** (otherwise every visitor would share the proxy's address). Direct hits use the first `X-Forwarded-For` hop.
Known limit: someone calling the backend directly with a forged `x-client-ua` gets no address tracking, only the browser-id layer.
Addresses are stored only as a salted hash (`WALL_SALT`).

## Exemptions (for the owner's own testing)
Only server-side secrets exempt a request: header `x-wall-bypass` equal to `WALL_BYPASS_KEY`, or an `anon_id` listed in `WALL_EXEMPT_IDS`
(comma-separated). Client-supplied "internal" flags and `test-` id prefixes are **not** exempt (they are forgeable). Consequence: running
`eval_redteam.py`, `eval_golden.py` or `eval_quality.py --mode llm` against the live backend can earn strikes for the test browser; use the bypass key.

## Token ledger and reserved capacity (`quota.py`)
Every answer's provider token counts are noted per browser and per model over a rolling 24 h. Two rules:
- **Per-browser ceiling** `QUOTA_BROWSER_CAP` (default 100,000 tokens/24 h): beyond it that browser gets no model answers until usage rolls off.
- **Reserve mode**: when all models' usage together reaches `QUOTA_RESERVE_PCT` (default 88%) of the combined daily budget, only browsers in good
  standing (no strikes, not flagged in Insights, own usage under `QUOTA_HEAVY` = 40,000) still get model calls. Everyone else gets the degraded answer
  with an explanatory line. Reserve ends by itself as usage rolls off.
The pool assumes every model has the same daily limit (`GROQ_LIMIT_TPD`); if a fallback model has a different limit the percentage is approximate.
Ledger state is in memory only (a restart resets it; it refills as answers are served).

## Groq limit tracking (`groq_usage.py`)
Reads `x-ratelimit-*` response headers and parses 429 messages ("Limit N, Used M, Requested R") to learn real remaining capacity per model. Tokens
per day is not in the headers, so the daily figure is the setting `GROQ_LIMIT_TPD` (default 200,000; `GROQ_LIMIT_TPM` 8,000; `GROQ_LIMIT_RPD`
1,000). Change them if Groq changes the plan. `POST /api/metrics/groq-check` sends a 1-token probe to each model (at most one every 20 seconds).

## Model switching on a limit (`query_server._create`)
On a 429 the model is put on a cooldown (`_cooldown`, the wait Groq asked for, capped at 300 s) and skipped while another model in the chain is not cooling.
When a backup model answers, `switch_notice` sends one sentence to the client (SSE `notice` event, or `notice` in the JSON reply) saying whether the main model's
daily or per-minute limit was reached. When every model was refused for a rate limit, the degraded answer starts with **Limit reached** and the shortest wait
Groq reported; other failures keep the "isn't responding" wording. The cooldown is in memory only.

## Watch list scoring (`watch.py`)
Ranks browsers to look at; it never blocks anyone by itself. Score = guard-category weights (injection/threat 5, harmful 4, student-info 4, staff-info 3,
homework 1, self-harm 0) + odd refusals + burst (10 questions in 10 min) + long questions + repeats + rate-limit hits + token share. Watch at 5, high at 10.
The Overview tab ("Needs attention") summarises the Groq limit, reserve mode, high-watch browsers with no action, banned/paused counts, undelivered
messages, flagged answers and the degraded-answer rate.

## Failure behaviour (summary)
| Failure | Result |
|---|---|
| Wall code raises | request is served (fails open), error printed to the log |
| Boot replay not finished or Supabase down | wall starts empty |
| `METRICS_TOKEN` unset | all `/api/metrics*` return 503 (Insights disabled) |
| Quota ledger error | treated as "not held" |
| Direct-to-backend caller without a proxy key | browser-id layer only |

## Open decisions (not implemented)
- No on-page pop-up for warnings: they appear as the chat reply to the next message (decided with the owner).
- `WALL_SALT` has a public default (`nuevai-wall`) because the repository is public; set a private value on Render so address hashes cannot be
  reproduced offline from a known address.
