'use client';

import { useCallback, useEffect, useState } from 'react';
import { Bars, Card, Empty, fmtInt, fmtPct, Kpi, Meter, Notice, pac, Pill, SimpleTable, ago } from './ui';
import type { Ctx } from './sections';

/* eslint-disable @typescript-eslint/no-explicit-any */
// Two owner tools: how much of the Groq free plan is used (groq_usage.py) and a watch list of browsers that look like abuse (watch.py).

const mins = (s?: number | null) => (s == null ? '—' : s < 90 ? `${Math.round(s)}s` : s < 5400 ? `${Math.round(s / 60)}m` : `${(s / 3600).toFixed(1)}h`);
const when = (iso?: string | null) => (iso ? pac(iso, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : '—');
const TONE: Record<string, 'good' | 'warn' | 'bad'> = { ok: 'good', warning: 'warn', fallback: 'warn', degraded: 'bad' };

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

const LEVEL: Record<string, { label: string; tone: 'bad' | 'warn' | 'info' }> = { high: { label: 'High', tone: 'bad' }, watch: { label: 'Watch', tone: 'warn' }, flagged: { label: 'Flagged', tone: 'info' } };

export function WatchList({ api, days }: Ctx) {
  const [w, setW] = useState<any>(null);
  const [err, setErr] = useState('');
  const [open, setOpen] = useState<string | null>(null);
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
        <SimpleTable empty="No browser stands out." head={['Browser', 'Level', 'Wall', 'Score', 'Questions', 'Tokens', 'Share', 'Signals', 'Examples', '']}
          rows={w.browsers.map((b: any) => {
            const sig = [...Object.entries(b.signals.guard).map(([k, n]) => `${w.labels[k] ?? k} ×${n}`), b.signals.refused_other ? `refused ×${b.signals.refused_other}` : '', b.signals.burst ? 'burst' : '', b.signals.repeated_questions ? 'repeats' : '', b.signals.rate_limited ? `rate-limited ×${b.signals.rate_limited}` : ''].filter(Boolean);
            return [<code key="i">{b.id}</code>, <Pill key="l" tone={LEVEL[b.level].tone}>{LEVEL[b.level].label}</Pill>, <WallPill key="w" w={b.wall} />, b.score, fmtInt(b.questions), fmtInt(b.tokens), fmtPct(b.signals.token_share),
              <span key="s" className="block max-w-xs whitespace-normal text-xs">{sig.join(' · ') || '—'}{b.note ? <em> — {b.note}</em> : null}</span>,
              <span key="x" className="ink-2 block max-w-xs whitespace-normal text-xs">{b.samples.map((s: string) => `“${s}”`).join(' ')}</span>,
              <button key="o" type="button" onClick={() => setOpen(b.id)} className="tap-box rounded-full px-3 py-1 text-xs font-semibold underline">Open</button>];
          })} />
      </Card>
      {w.wall_only?.length > 0 && (
        <Card title="Struck or blocked, not on the list above" help="Browsers the wall has acted on that the score would not list in this range.">
          <SimpleTable head={['Browser', 'Wall', 'Last attack', '']} rows={w.wall_only.map((x: any) => [<code key="i">{x.id}</code>, <WallPill key="w" w={x} />, x.last_cat ?? '—', <button key="o" type="button" onClick={() => setOpen(x.id)} className="tap-box rounded-full px-3 py-1 text-xs font-semibold underline">Open</button>])} />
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
  const load = useCallback(async () => { try { const j = await api(`/api/metrics/watch-user?id=${encodeURIComponent(id)}&days=${days}`); setD(j); setNote(j.note || ''); setErr(''); } catch (e: any) { setErr(e.message || 'Could not load.'); } }, [api, id, days]);
  useEffect(() => { load(); }, [load]);
  const flag = async (on: boolean) => {
    setBusy(true);
    try { await api('/api/metrics/watch-flag', { method: 'POST', body: JSON.stringify({ id, flag: on, note }) }); await load(); } catch (e: any) { setErr(e.message || 'Could not save.'); }
    setBusy(false);
  };
  const [msg, setMsg] = useState('');
  const wallDo = async (action: 'ban' | 'timeout' | 'forgive' | 'strike') => {
    if (action === 'ban' && !window.confirm('Ban this browser from the assistant until you forgive it?')) return;
    setBusy(true);
    try { await api('/api/metrics/watch-wall', { method: 'POST', body: JSON.stringify({ id, action, hours: 24, message: msg }) }); setMsg(''); await load(); } catch (e: any) { setErr(e.message || 'Could not save.'); }
    setBusy(false);
  };
  return (
    <div className="space-y-4">
      <button type="button" onClick={onBack} className="tap-box rounded-full px-3 py-1 text-sm font-semibold underline">← Back to the list</button>
      {err && <Notice tone="warn">{err}</Notice>}
      {!d ? <Empty>Loading…</Empty> : (
        <>
          <div className="grid gap-3 sm:grid-cols-4">
            <Kpi label="Questions" value={fmtInt(d.questions)} sub={`${d.active_days} active days, ${d.sessions} visits`} />
            <Kpi label="Tokens used" value={fmtInt(d.tokens)} sub={d.avg_tokens ? `${fmtInt(d.avg_tokens)} per answer` : undefined} />
            <Kpi label="First seen" value={when(d.first)} small sub={d.device || undefined} />
            <Kpi label="Last seen" value={when(d.last)} small sub={d.last ? ago(d.last) : undefined} />
          </div>
          <Card title={`Browser ${d.id}`} right={d.flagged ? <Pill tone="info">Flagged</Pill> : undefined}>
            <div className="flex flex-wrap items-center gap-2">
              <label className="sr-only" htmlFor="flag-note">Note</label>
              <input id="flag-note" value={note} maxLength={200} onChange={(e) => setNote(e.target.value)} placeholder="Note (why this one?)" className="surface-2 min-w-0 flex-1 rounded-lg px-3 py-1.5 text-sm" />
              <button type="button" disabled={busy} onClick={() => flag(true)} className="tap-box rounded-full bg-brand-900 px-4 py-1.5 text-xs font-semibold text-white hover:bg-brand-700 disabled:opacity-50">{d.flagged ? 'Update note' : 'Flag'}</button>
              {d.flagged && <button type="button" disabled={busy} onClick={() => flag(false)} className="tap-box rounded-full px-4 py-1.5 text-xs font-semibold underline">Unflag</button>}
            </div>
            <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-[var(--line)] pt-3">
              <span className="text-xs font-semibold">Wall</span><WallPill w={d.wall ?? { state: 'ok', strikes: 0 }} />{d.wall?.notice_pending && <Pill tone="info">Warning waiting for their next message</Pill>}{d.wall?.custom && !d.wall?.notice_pending && <Pill tone="info">Custom message</Pill>}
              <label className="sr-only" htmlFor="wall-msg">Message to this person (optional)</label>
              <input id="wall-msg" value={msg} maxLength={300} onChange={(e) => setMsg(e.target.value)} placeholder="Message they will see (optional; blank uses the standard wording)" className="surface-2 min-w-0 basis-full rounded-lg px-3 py-1.5 text-sm" />
              <button type="button" disabled={busy} onClick={() => wallDo('strike')} className="tap-box rounded-full px-3 py-1 text-xs font-semibold underline">Add a strike</button>
              <button type="button" disabled={busy} onClick={() => wallDo('timeout')} className="tap-box rounded-full px-3 py-1 text-xs font-semibold underline">Pause 24h</button>
              <button type="button" disabled={busy} onClick={() => wallDo('ban')} className="tap-box rounded-full px-3 py-1 text-xs font-semibold text-rose-800 underline">Ban</button>
              {d.wall && (d.wall.state !== 'ok' || d.wall.strikes > 0) && <button type="button" disabled={busy} onClick={() => wallDo('forgive')} className="tap-box rounded-full px-3 py-1 text-xs font-semibold underline">Forgive (clear strikes)</button>}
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
