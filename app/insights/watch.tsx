'use client';

import { useCallback, useEffect, useState } from 'react';
import { Bars, Card, Empty, fmtInt, fmtPct, HBars, Kpi, Meter, Notice, pac, Pill, SimpleTable, ago } from './ui';
import type { Ctx } from './sections';

/* eslint-disable @typescript-eslint/no-explicit-any */
// Two owner tools: how much of the Groq free plan is used (groq_usage.py) and a watch list of browsers that look like abuse (watch.py).

const mins = (s?: number | null) => (s == null ? '—' : s < 90 ? `${Math.round(s)}s` : s < 5400 ? `${Math.round(s / 60)}m` : `${(s / 3600).toFixed(1)}h`);
const when = (iso?: string | null) => (iso ? pac(iso, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : '—');
const TONE: Record<string, 'good' | 'warn' | 'bad'> = { ok: 'good', warning: 'warn', fallback: 'warn', degraded: 'bad' };

function TokenBreakdown({ tb }: { tb: any }) {
  if (!tb || !tb.answers) return <Card title="Where the tokens go, per question"><Empty>No answers with provider token counts in this range yet. New answers record the split; older ones cannot be broken down.</Empty></Card>;
  const parts: any[] = (tb.parts || []).filter((x: any) => x.avg != null);
  const comp = tb.completion;
  const rows = [
    ...parts.map((x) => ({ label: x.label, value: x.avg, right: `${fmtInt(x.avg)} tokens`, sub: undefined as string | undefined })),
    ...(comp ? [comp.reasoning_avg != null
      ? { label: 'Model thinking (reasoning, hidden)', value: comp.reasoning_avg, right: `${fmtInt(comp.reasoning_avg)} tokens`, sub: undefined }
      : { label: 'Answer written (includes any hidden thinking)', value: comp.avg, right: `${fmtInt(comp.avg)} tokens`, sub: undefined }] : []),
    ...(comp && comp.visible_avg != null ? [{ label: 'Answer text the visitor sees', value: comp.visible_avg, right: `${fmtInt(comp.visible_avg)} tokens`, sub: undefined }] : []),
    ...(tb.wasted && tb.wasted.tokens ? [{ label: 'Wasted on empty replies that were retried (averaged over all answers)', value: Math.round(tb.wasted.tokens / tb.answers), right: `${fmtInt(Math.round(tb.wasted.tokens / tb.answers))} tokens`, sub: undefined }] : []),
  ];
  return (
    <Card title="Where the tokens go, per question" help="Averages over every answer in the selected range that called the model (cached answers, lunch, calendar and canned replies cost no Groq tokens). The prompt is what we send; the completion is what Groq writes back. Both count against the limit.">
      <div className="mb-3 grid gap-3 sm:grid-cols-4">
        <Kpi label="Average per answered question" value={fmtInt(tb.avg_total)} sub={`${fmtInt(tb.answers)} answers measured`} />
        <Kpi label="Sent to the model (prompt)" value={fmtInt(tb.avg_prompt)} sub={tb.context_share != null ? `${fmtPct(tb.context_share)} is retrieved school info` : undefined} />
        <Kpi label="Written back (completion)" value={fmtInt(comp?.avg)} sub={comp?.reasoning_avg != null ? `${fmtInt(comp.reasoning_avg)} is hidden thinking` : 'thinking not reported'} />
        <Kpi label="Wasted on retries" value={tb.wasted ? fmtInt(tb.wasted.tokens) : '0'} sub={tb.wasted && tb.wasted.answers ? `${tb.wasted.answers} answers, ${fmtPct(tb.wasted.share, 1)} of all tokens` : 'none in this range'} />
      </div>
      <HBars rows={rows} empty="The prompt split is only recorded for answers made after this feature shipped." />
      <p className="ink-2 mt-2 text-xs">{tb.embedding?.note}</p>
      {tb.by_route?.length > 0 && (
        <div className="mt-4"><SimpleTable caption="By route and model" head={['Group', 'Answers', 'Avg prompt', 'Avg written']}
          rows={[...tb.by_model.map((x: any) => [x.model, fmtInt(x.answers), fmtInt(x.avg_prompt), fmtInt(x.avg_completion)]), ...tb.by_route.map((x: any) => [`route: ${x.route}`, fmtInt(x.answers), fmtInt(x.avg_prompt), fmtInt(x.avg_completion)])]} /></div>
      )}
      <div className="mt-4">
        <SimpleTable caption="Most expensive questions in this range" empty="None." head={['When', 'Question', 'Total', 'Prompt', 'Context', 'Written', 'Thinking', 'Wasted']}
          rows={(tb.top || []).map((x: any) => [when(x.t), <span key="q" className="wrap-any">{x.q || '—'}</span>, fmtInt(x.prompt + x.completion + (x.wasted || 0)), fmtInt(x.prompt), x.tb ? `${fmtInt(x.tb.ctx)}${x.chunks ? ` (${x.chunks} docs)` : ''}` : '—', fmtInt(x.completion), x.reasoning ? fmtInt(x.reasoning) : '—', x.wasted ? fmtInt(x.wasted) : '—'])} />
      </div>
      <p className="ink-2 mt-2 text-xs">{tb.note}</p>
    </Card>
  );
}

export function GroqLimit({ m, api, reload }: Ctx) {
  const g = m.groq;
  const live = m.server?.groq_live;
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const check = async () => {
    setBusy(true); setMsg('');
    try { await api('/api/metrics/groq-check', { method: 'POST', body: JSON.stringify({}) }); reload(); setMsg('Asked Groq. Numbers below are updated.'); }
    catch (e: any) { setMsg(e.message || 'Could not reach Groq.'); }
    setBusy(false);
  };
  if (!g) return <Empty>No Groq data yet.</Empty>;
  return (
    <div className="space-y-4">
      <Notice tone={g.level === 'ok' ? 'info' : 'warn'}><strong>{g.level === 'ok' ? 'OK' : g.level === 'degraded' ? 'Degraded' : g.level === 'fallback' ? 'Using backup models' : 'Getting close'}.</strong> {g.headline}</Notice>
      <div className="grid gap-3 sm:grid-cols-3">
        <Kpi label="Cut-offs, last 24h" value={fmtInt(g.cutoffs_24h)} sub="times Groq refused a request (429)" />
        <Kpi label="Tokens, last 24h" value={fmtInt(g.models.reduce((a: number, x: any) => a + x.tokens_24h, 0))} sub="this site only" />
        <Kpi label="Daily limit per model" value={fmtInt(g.limits.tpd)} sub={`${fmtInt(g.limits.tpm)} tokens/min, ${fmtInt(g.limits.rpd)} requests/day`} />
      </div>
      <Card title="Each model against its daily limit" help="Rolling 24 hours: tokens age out an hour at a time, so the limit does not reset at midnight.">
        {!g.models.length ? <Empty>No answers with token counts in the last 24 hours.</Empty> : (
          <ul className="space-y-4">
            {g.models.map((x: any) => (
              <li key={x.model}>
                <div className="mb-1 flex flex-wrap items-baseline justify-between gap-2 text-sm">
                  <span className="font-semibold">{x.model}</span>
                  <span className="tabular-nums">{fmtInt(x.tokens_24h)} of {fmtInt(x.cap)} ({fmtPct(x.pct ?? 0)})</span>
                </div>
                <Meter value={x.tokens_24h} max={x.cap} label={`${x.model} tokens used in 24 hours`} />
                <p className="ink-2 mt-1 text-xs">
                  About {x.answers_left == null ? '—' : fmtInt(x.answers_left)} answers left at {x.avg_tokens_per_answer == null ? '—' : fmtInt(x.avg_tokens_per_answer)} tokens each · burning {fmtInt(x.burn_per_min)}/min over the last hour
                  {x.exhaust_eta ? ` · runs out about ${when(x.exhaust_eta)} at that pace` : ''} · frees {fmtInt(x.frees_in_1h)} within the hour, {fmtInt(x.frees_in_6h)} within 6 hours · {x.cutoffs_24h} cut-offs{x.est_tokens ? ` · ${fmtInt(x.est_tokens)} tokens estimated` : ''}
                </p>
              </li>
            ))}
          </ul>
        )}
      </Card>
      <TokenBreakdown tb={m.token_breakdown} />
      <Card title="Tokens per hour" right={<span className="ink-2 text-xs">oldest to newest</span>}>
        <Bars title="Tokens per hour, last 24 hours" data={g.hourly.map((h: any) => ({ label: when(h.t), value: h.tokens, tip: `${when(h.t)}: ${fmtInt(h.tokens)} tokens, ${h.answers} answers, ${h.n429} cut-offs` }))} unit=" tokens" />
      </Card>
      <Card title="What Groq says" right={<button type="button" disabled={busy} onClick={check} className="tap-box rounded-full bg-brand-900 px-4 py-1.5 text-xs font-semibold text-white hover:bg-brand-700 disabled:opacity-50">{busy ? 'Checking…' : 'Check now'}</button>}
        help="Read from Groq's response headers. They show requests per day and tokens per minute only; Groq does not send the daily token count, it appears only in a cut-off message. Cleared when the server restarts.">
        {msg && <p className="ink-2 mb-2 text-xs" role="status">{msg}</p>}
        {!live || !Object.keys(live.models || {}).length ? <Empty>Nothing since the last restart. Press Check now.</Empty> : (
          <SimpleTable head={['Model', 'Requests left today', 'Tokens left this minute', 'Seen']} rows={Object.entries(live.models).map(([k, v]: any) => [k, `${fmtInt(v.rpd_remaining)} of ${fmtInt(v.rpd_limit)}`, `${fmtInt(v.tpm_remaining)} of ${fmtInt(v.tpm_limit)}`, `${mins(v.age_s)} ago`])} />
        )}
      </Card>
      <Card title="Recent cut-offs" help="Used and Limit are Groq's own daily numbers, taken from its error message. Retry is how long Groq said to wait.">
        <SimpleTable empty="No cut-offs in the last 24 hours." head={['When', 'Model', 'Used', 'Limit', 'Retry in', 'What the visitor got']}
          rows={g.recent_cutoffs.map((c: any) => [when(c.t), c.model ?? '—', c.used == null ? '—' : fmtInt(c.used), c.limit == null ? '—' : fmtInt(c.limit), mins(c.retry_s), <Pill key="o" tone={c.outcome === 'degraded' ? 'bad' : 'warn'}>{c.outcome}</Pill>])} />
      </Card>
      <p className="ink-2 text-xs">{g.note}</p>
    </div>
  );
}

const WALL_TONE: Record<string, 'good' | 'warn' | 'bad'> = { ok: 'good', timeout: 'warn', ban: 'bad' };
const WALL_LABEL: Record<string, string> = { ok: 'Clear', timeout: 'Paused', ban: 'Banned' };
const until = (t?: number | null) => (t ? new Date(t * 1000).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : '');
function WallPill({ w }: { w?: any }) {
  if (!w) return <span className="ink-2 text-xs">—</span>;
  return <span className="text-xs"><Pill tone={WALL_TONE[w.state] ?? 'neutral'}>{WALL_LABEL[w.state] ?? w.state}</Pill> {w.strikes ? `${w.strikes} strike${w.strikes === 1 ? '' : 's'}` : ''}{w.state === 'timeout' && w.until ? ` until ${until(w.until)}` : ''}</span>;
}

export const OPEN_KEY = 'insights.openBrowser';
function HistoryButton({ id, onOpen }: { id: string; onOpen: (id: string) => void }) {
  return (
    <button type="button" onClick={() => onOpen(id)} aria-label={`Open all history for browser ${id}`}
      className="tap-box flex min-h-11 items-center gap-2 rounded-xl bg-brand-900 px-4 py-2 text-sm font-semibold text-white hover:bg-brand-700">
      <span>View history</span><code className="rounded bg-white/15 px-1.5 py-0.5 text-[11px]">{id}</code><span aria-hidden>→</span>
    </button>
  );
}

const LEVEL: Record<string, { label: string; tone: 'bad' | 'warn' | 'info' }> = { high: { label: 'High', tone: 'bad' }, watch: { label: 'Watch', tone: 'warn' }, flagged: { label: 'Flagged', tone: 'info' } };

export function WatchList({ api, days }: Ctx) {
  const [w, setW] = useState<any>(null);
  const [err, setErr] = useState('');
  const [open, setOpen] = useState<string | null>(() => { try { const v = sessionStorage.getItem(OPEN_KEY); if (v) sessionStorage.removeItem(OPEN_KEY); return v; } catch { return null; } });
  const load = useCallback(async () => { try { setW(await api(`/api/metrics/watch?days=${days || 90}`)); setErr(''); } catch (e: any) { setErr(e.message || 'Could not load.'); } }, [api, days]);
  useEffect(() => { load(); }, [load]);
  if (err) return <Notice tone="warn">{err}</Notice>;
  if (!w) return <Empty>Loading…</Empty>;
  if (open) return <Detail id={open} days={days || 90} api={api} onBack={() => { setOpen(null); load(); }} />;
  return (
    <div className="space-y-4">
      {w.quota && (
        <Card title="Reserved for real users" help="When the free daily capacity is this full, only browsers with no strikes, not flagged, and light use get model answers. Everyone keeps lunch, calendar, links and saved answers. A single browser is also held after the per-browser ceiling.">
          <div className="grid gap-3 sm:grid-cols-3">
            <Kpi label="Daily capacity used" value={fmtPct(w.quota.pool_pct)} sub={`reserve starts at ${fmtPct(w.quota.reserve_at)}`} />
            <Kpi label="Per-browser ceiling" value={fmtInt(w.quota.browser_cap)} sub="tokens in a rolling 24 hours" />
            <Kpi label="Counts as heavy" value={fmtInt(w.quota.heavy)} sub={`${w.quota.flagged} flagged browsers held first`} />
          </div>
          {w.quota.pool_pct >= w.quota.reserve_at && <p className="mt-3"><Pill tone="warn">Reserve mode is on</Pill></p>}
        </Card>
      )}
      <Card title="Browsers worth a look" help={w.note}>
        <p className="ink-2 mb-3 text-xs">{w.considered} browsers asked something in this range; {w.browsers.length} are listed. High is a score of {w.thresholds.high}+, watch is {w.thresholds.watch}+. Nothing here blocks anyone.</p>
        <SimpleTable empty="No browser stands out." head={['History', 'Level', 'Wall', 'Score', 'Questions', 'Tokens', 'Share', 'Signals', 'Examples']}
          rows={w.browsers.map((b: any) => {
            const sig = [...Object.entries(b.signals.guard).map(([k, n]) => `${w.labels[k] ?? k} ×${n}`), b.signals.refused_other ? `refused ×${b.signals.refused_other}` : '', b.signals.burst ? 'burst' : '', b.signals.repeated_questions ? 'repeats' : '', b.signals.rate_limited ? `rate-limited ×${b.signals.rate_limited}` : ''].filter(Boolean);
            return [<HistoryButton key="i" id={b.id} onOpen={setOpen} />, <Pill key="l" tone={LEVEL[b.level].tone}>{LEVEL[b.level].label}</Pill>, <WallPill key="w" w={b.wall} />, b.score, fmtInt(b.questions), fmtInt(b.tokens), fmtPct(b.signals.token_share),
              <span key="s" className="block max-w-xs whitespace-normal text-xs">{sig.join(' · ') || '—'}{b.note ? <em> — {b.note}</em> : null}</span>,
              <span key="x" className="ink-2 block max-w-xs whitespace-normal text-xs">{b.samples.map((s: string) => `“${s}”`).join(' ')}</span>];
          })} />
      </Card>
      {w.wall_only?.length > 0 && (
        <Card title="Struck or blocked, not on the list above" help="Browsers the wall has acted on that the score would not list in this range.">
          <SimpleTable head={['History', 'Wall', 'Last attack']} rows={w.wall_only.map((x: any) => [<HistoryButton key="i" id={x.id} onOpen={setOpen} />, <WallPill key="w" w={x} />, x.last_cat ?? '—'])} />
        </Card>
      )}
    </div>
  );
}

function Detail({ id, days, api, onBack }: { id: string; days: number; api: Ctx['api']; onBack: () => void }) {
  const [d, setD] = useState<any>(null);
  const [err, setErr] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [done, setDone] = useState('');
  const load = useCallback(async () => { try { const j = await api(`/api/metrics/watch-user?id=${encodeURIComponent(id)}&days=${days}`); setD(j); setNote(j.note || ''); setErr(''); } catch (e: any) { setErr(e.message || 'Could not load.'); } }, [api, id, days]);
  useEffect(() => { load(); }, [load]);
  const flag = async (on: boolean) => {
    setBusy(true);
    try { await api('/api/metrics/watch-flag', { method: 'POST', body: JSON.stringify({ id, flag: on, note }) }); await load(); } catch (e: any) { setErr(e.message || 'Could not save.'); }
    setBusy(false);
  };
  const DONE: Record<string, string> = {
    message: 'Message queued. They will see it as the reply to their next message, and it will show “Delivered” below once they do.',
    strike: 'Strike added. The ladder moved up one step.',
    timeout: 'Paused for 24 hours. They see the pause message the next time they try to chat.',
    ban: 'Banned. They see the block message the next time they try to chat.',
    forgive: 'Forgiven. Strikes cleared and any pause or ban lifted.',
  };
  const act = async (action: 'ban' | 'timeout' | 'forgive' | 'strike' | 'message') => {
    if (action === 'message' && !msg.trim()) { setErr('Type a message first.'); return; }
    if (action === 'ban' && !window.confirm('Ban this browser from the assistant until you forgive it?')) return;
    setBusy(true); setErr(''); setDone('');
    try {
      await api('/api/metrics/watch-wall', { method: 'POST', body: JSON.stringify({ id, action, hours: 24, message: msg }) });
      setDone(DONE[action]); if (action !== 'forgive') setMsg(''); await load();
    } catch (e: any) { setErr(e.message || 'Could not save.'); }
    setBusy(false);
  };
  const w = d?.wall;
  const big = 'tap-box flex min-h-[64px] flex-col items-start justify-center rounded-xl px-4 py-2 text-left text-sm font-semibold disabled:opacity-50';
  return (
    <div className="space-y-4">
      <button type="button" onClick={onBack} className="tap-box min-h-11 rounded-xl px-4 py-2 text-sm font-semibold underline">← Back to the list</button>
      {err && <Notice tone="warn">{err}</Notice>}
      {!d ? <Empty>Loading…</Empty> : (
        <>
          <div className="grid gap-3 sm:grid-cols-4">
            <Kpi label="Questions" value={fmtInt(d.questions)} sub={`${d.active_days} active days, ${d.sessions} visits`} />
            <Kpi label="Tokens used" value={fmtInt(d.tokens)} sub={d.avg_tokens ? `${fmtInt(d.avg_tokens)} per answer` : undefined} />
            <Kpi label="First seen" value={when(d.first)} small sub={d.device || undefined} />
            <Kpi label="Last seen" value={when(d.last)} small sub={d.last ? ago(d.last) : undefined} />
          </div>

          <Card title={`Moderate browser ${d.id}`} right={<WallPill w={w ?? { state: 'ok', strikes: 0 }} />}>
            <label htmlFor="wall-msg" className="text-xs font-semibold">Message to this person <span className="ink-2 font-normal">(optional for strike, pause and ban; required to send)</span></label>
            <textarea id="wall-msg" value={msg} maxLength={300} rows={2} onChange={(e) => setMsg(e.target.value)}
              placeholder="Plain words, for example: This is a school project; please keep questions about Nueva."
              className="surface-2 mt-1 w-full rounded-xl px-3 py-2 text-sm" />
            <p className="ink-2 mt-1 text-right text-[11px]" aria-live="polite">{msg.length}/300</p>
            <div className="mt-2 grid grid-cols-2 gap-3 lg:grid-cols-5">
              <button type="button" disabled={busy || !msg.trim()} onClick={() => act('message')} className={`${big} bg-brand-900 text-white hover:bg-brand-700`}>Send message<span className="text-[11px] font-normal opacity-80">no strike</span></button>
              <button type="button" disabled={busy} onClick={() => act('strike')} className={`${big} bg-amber-500/20 text-amber-900 hover:bg-amber-500/30`}>Add a strike<span className="text-[11px] font-normal">warn → pause → ban</span></button>
              <button type="button" disabled={busy} onClick={() => act('timeout')} className={`${big} bg-orange-500/20 text-orange-900 hover:bg-orange-500/30`}>Pause 24 hours<span className="text-[11px] font-normal">chat held</span></button>
              <button type="button" disabled={busy} onClick={() => act('ban')} className={`${big} bg-rose-600 text-white hover:bg-rose-700`}>Ban<span className="text-[11px] font-normal opacity-90">until you forgive</span></button>
              <button type="button" disabled={busy} onClick={() => act('forgive')} className={`${big} bg-emerald-500/20 text-emerald-900 hover:bg-emerald-500/30`}>Forgive<span className="text-[11px] font-normal">clear strikes</span></button>
            </div>
            {done && <p className="mt-3 rounded-lg bg-emerald-500/10 px-3 py-2 text-sm text-emerald-900" role="status">✓ {done}</p>}
            <dl className="mt-3 grid gap-x-6 gap-y-1 text-sm sm:grid-cols-2">
              <div><dt className="ink-2 inline text-xs">Message: </dt><dd className="inline">{!w?.notice_at && !w?.custom ? 'none sent' : w?.notice_pending ? `Waiting since ${when(new Date((w.notice_at ?? 0) * 1000).toISOString())}, shown on their next message` : w?.delivered_at ? `Delivered ${when(new Date(w.delivered_at * 1000).toISOString())}` : 'Applies to their pause or ban'}</dd></div>
              <div><dt className="ink-2 inline text-xs">Blocked attempts: </dt><dd className="inline">{w?.blocked_at ? `last tried ${when(new Date(w.blocked_at * 1000).toISOString())} (so they saw the message)` : 'none yet'}</dd></div>
            </dl>
          </Card>

          <Card title="Your private note">
            <div className="flex flex-wrap items-center gap-2">
              <label className="sr-only" htmlFor="flag-note">Note</label>
              <input id="flag-note" value={note} maxLength={200} onChange={(e) => setNote(e.target.value)} placeholder="Why is this one on the list?" className="surface-2 min-h-11 min-w-0 flex-1 rounded-xl px-3 py-2 text-sm" />
              <button type="button" disabled={busy} onClick={() => flag(true)} className="tap-box min-h-11 rounded-xl bg-brand-900 px-4 py-2 text-sm font-semibold text-white hover:bg-brand-700 disabled:opacity-50">{d.flagged ? 'Update note' : 'Flag'}</button>
              {d.flagged && <button type="button" disabled={busy} onClick={() => flag(false)} className="tap-box min-h-11 rounded-xl px-4 py-2 text-sm font-semibold underline">Unflag</button>}
            </div>
            {Object.keys(d.guard_hits).length > 0 && <p className="ink-2 mt-2 text-xs">Caught by the safety rules: {Object.entries(d.guard_hits).map(([k, n]) => `${k} ×${n}`).join(', ')}</p>}
          </Card>

          <Card title="Every question and the answer it got" help={d.note_privacy}>
            {d.truncated && <p className="ink-2 mb-2 text-xs">Showing the most recent {d.log.length}.</p>}
            {!d.log.length ? <Empty>No questions in this range.</Empty> : (
              <ol className="space-y-3">
                {[...d.log].reverse().map((r: any, i: number) => (
                  <li key={i} className="border-t border-[var(--line)] pt-3 first:border-0 first:pt-0">
                    <p className="ink-2 flex flex-wrap items-center gap-2 text-xs">{when(r.t)}{r.guard_label && <Pill tone="bad">{r.guard_label}</Pill>}{r.refused && <Pill tone="warn">refused</Pill>}{r.degraded && <Pill tone="warn">degraded</Pill>}
                      <span>{r.route ?? ''}{r.model ? ` · ${r.model}` : ''}{r.tokens ? ` · ${fmtInt(r.tokens)} tokens` : ''}</span></p>
                    <p className="wrap-any mt-1 text-sm"><strong>Q:</strong> {r.q}</p>
                    <p className="ink-2 wrap-any mt-1 text-sm"><strong>A:</strong> {r.answer || '—'}</p>
                  </li>
                ))}
              </ol>
            )}
          </Card>
        </>
      )}
    </div>
  );
}
