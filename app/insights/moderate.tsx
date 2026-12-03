'use client';

import { useCallback, useEffect, useState } from 'react';
import { Card, Empty, fmtInt, Kpi, Notice, pac, Pill, ago } from './ui';
import type { Ctx } from './sections';

/* eslint-disable @typescript-eslint/no-explicit-any */
// One browser, everything the owner can do about it: name it, see what the wall and you did to it, lift a pause, trust it, ban it, and read every question.

export const when = (iso?: string | null) => (iso ? pac(iso, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : '—');
const sec = (t?: number | null) => (t ? when(new Date(t * 1000).toISOString()) : '');
const WALL_TONE: Record<string, 'good' | 'warn' | 'bad'> = { ok: 'good', timeout: 'warn', ban: 'bad' };
const WALL_LABEL: Record<string, string> = { ok: 'Clear', timeout: 'Paused', ban: 'Banned' };

export function WallPill({ w }: { w?: any }) {
  if (!w) return <span className="ink-2 text-xs">—</span>;
  return (
    <span className="text-xs">
      <Pill tone={WALL_TONE[w.state] ?? 'neutral'}>{WALL_LABEL[w.state] ?? w.state}</Pill>{w.trusted ? <> <Pill tone="info">Trusted</Pill></> : null}{' '}
      {w.strikes ? `${w.strikes} strike${w.strikes === 1 ? '' : 's'}` : ''}
      {w.state === 'timeout' && w.until ? ` · until ${sec(w.until)}` : ''}{w.via_address ? ' · because of its network address' : ''}
    </span>
  );
}

export const held = (w?: any) => !!w && (w.state === 'timeout' || w.state === 'ban');

const DURATIONS = [{ m: 15, l: '15 minutes' }, { m: 60, l: '1 hour' }, { m: 360, l: '6 hours' }, { m: 1440, l: '24 hours' }, { m: 10080, l: '7 days' }, { m: 43200, l: '30 days' }];
const KIND_LABEL: Record<string, string> = { ban: 'Banned', timeout: 'Paused', forgive: 'Forgiven (strikes cleared)', lift: 'Pause or ban lifted', unstrike: 'Last strike undone', trust: 'Marked trusted', untrust: 'No longer trusted', message: 'Message sent' };

export function Detail({ id, days, api, onBack }: { id: string; days: number; api: Ctx['api']; onBack: () => void }) {
  const [d, setD] = useState<any>(null);
  const [err, setErr] = useState('');
  const [note, setNote] = useState('');
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [mins, setMins] = useState(1440);
  const [done, setDone] = useState('');
  const load = useCallback(async () => {
    try { const j = await api(`/api/metrics/watch-user?id=${encodeURIComponent(id)}&days=${days}`); setD(j); setNote(j.note || ''); setName(j.name || ''); setErr(''); }
    catch (e: any) { setErr(e.message || 'Could not load.'); }
  }, [api, id, days]);
  useEffect(() => { load(); }, [load]);

  const saveProfile = async (flagOn: boolean, text = 'Saved.') => {
    setBusy(true); setErr(''); setDone('');
    try { await api('/api/metrics/watch-flag', { method: 'POST', body: JSON.stringify({ id, flag: flagOn, note, name }) }); setDone(text); await load(); }
    catch (e: any) { setErr(e.message || 'Could not save.'); }
    setBusy(false);
  };
  const DONE: Record<string, string> = {
    message: 'Message queued. They will see it as the reply to their next message, and it will show “Delivered” below once they do.',
    strike: 'Strike added. The ladder moved up one step.',
    timeout: 'Paused. They see the pause message the next time they try to chat.',
    ban: 'Banned. They see the block message the next time they try to chat.',
    forgive: 'Forgiven. Strikes cleared and any pause or ban lifted.',
    lift: 'Unpaused. Chat works again right away; their strikes are kept.',
    unstrike: 'Last strike undone, and the pause or ban it caused is lifted.',
    trust: 'Trusted. The wall and the reserved-capacity rule no longer apply to this browser.',
    untrust: 'No longer trusted. The wall applies again.',
  };
  const act = async (action: string, extra: Record<string, unknown> = {}) => {
    if (action === 'message' && !msg.trim()) { setErr('Type a message first.'); return; }
    if (action === 'ban' && !window.confirm('Ban this browser from the assistant until you lift it?')) return;
    setBusy(true); setErr(''); setDone('');
    try {
      await api('/api/metrics/watch-wall', { method: 'POST', body: JSON.stringify({ id, action, minutes: action === 'timeout' ? mins : 0, message: msg, ...extra }) });
      setDone(DONE[action]); if (!['forgive', 'lift', 'unstrike', 'trust', 'untrust'].includes(action)) setMsg(''); await load();
    } catch (e: any) { setErr(e.message || 'Could not save.'); }
    setBusy(false);
  };
  const strikeFor = async (q: string) => {
    if (!window.confirm('Add a strike to this browser for this question?')) return;
    await act('strike', { message: msg });
    void q;
  };

  const w = d?.wall;
  const isHeld = held(w);
  const big = 'tap-box flex min-h-[64px] flex-col items-start justify-center rounded-xl px-4 py-2 text-left text-sm font-semibold disabled:opacity-50';
  return (
    <div className="space-y-4">
      <button type="button" onClick={onBack} className="tap-box min-h-11 rounded-xl px-4 py-2 text-sm font-semibold underline">← Back to the list</button>
      {err && <Notice tone="warn">{err}</Notice>}
      {!d ? <Empty>Loading…</Empty> : (
        <>
          <Card title={d.name ? `${d.name}` : `Browser ${d.id}`} right={<WallPill w={w ?? { state: 'ok', strikes: 0 }} />}>
            <div className="flex flex-wrap items-end gap-2">
              <div className="min-w-0 flex-1">
                <label htmlFor="u-name" className="text-xs font-semibold">Name <span className="ink-2 font-normal">(only you see it; use it to remember who this is)</span></label>
                <input id="u-name" value={name} maxLength={60} onChange={(e) => setName(e.target.value)} placeholder="For example: Sam, testing the strikes" className="surface-2 mt-1 min-h-11 w-full rounded-xl px-3 py-2 text-sm" />
              </div>
              <button type="button" disabled={busy || name === (d.name || '')} onClick={() => saveProfile(!!d.flagged, 'Name saved.')} className="tap-box min-h-11 rounded-xl bg-brand-900 px-4 py-2 text-sm font-semibold text-white hover:bg-brand-700 disabled:opacity-50">Save name</button>
            </div>
            <p className="ink-2 mt-2 text-xs">Browser id <code>{d.id}</code>. A browser is one device and one browser profile; the same person on another device is a different browser.</p>
          </Card>

          <div className="grid gap-3 sm:grid-cols-4">
            <Kpi label="Questions" value={fmtInt(d.questions)} sub={`${d.active_days} active days, ${d.sessions} visits`} />
            <Kpi label="Tokens used" value={fmtInt(d.tokens)} sub={d.avg_tokens ? `${fmtInt(d.avg_tokens)} per answer` : undefined} />
            <Kpi label="First seen" value={when(d.first)} small sub={d.device || undefined} />
            <Kpi label="Last seen" value={when(d.last)} small sub={d.last ? ago(d.last) : undefined} />
          </div>

          <Card title="Moderate" help="Every action is saved and survives a restart. Warnings and messages appear as the chat reply to their next message.">
            {isHeld && (
              <div className="mb-3 flex flex-wrap items-center justify-between gap-3 rounded-xl border-l-4 border-orange-500 px-4 py-3 surface-2">
                <p className="text-sm"><strong>{w.state === 'ban' ? 'Banned' : 'Paused'}</strong>{w.until ? ` until ${sec(w.until)}` : ''}{w.via_address ? ', because other browsers on its network address were sanctioned' : ''}. {w.blocked_at ? `They last tried to chat ${sec(w.blocked_at)}.` : ''}</p>
                <button type="button" disabled={busy} onClick={() => act('lift')} className="tap-box min-h-11 rounded-xl bg-emerald-600 px-5 py-2 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-50">{w.state === 'ban' ? 'Unban' : 'Unpause'} now</button>
              </div>
            )}
            <label htmlFor="wall-msg" className="text-xs font-semibold">Message to this person <span className="ink-2 font-normal">(optional for strike, pause and ban; required to send)</span></label>
            <textarea id="wall-msg" value={msg} maxLength={300} rows={2} onChange={(e) => setMsg(e.target.value)}
              placeholder="Plain words, for example: This is a school project; please keep questions about Nueva."
              className="surface-2 mt-1 w-full rounded-xl px-3 py-2 text-sm" />
            <p className="ink-2 mt-1 text-right text-[11px]" aria-live="polite">{msg.length}/300</p>
            <div className="mt-2 grid grid-cols-2 gap-3 lg:grid-cols-4">
              <button type="button" disabled={busy || !msg.trim()} onClick={() => act('message')} className={`${big} bg-brand-900 text-white hover:bg-brand-700`}>Send message<span className="text-[11px] font-normal opacity-80">no strike</span></button>
              <button type="button" disabled={busy} onClick={() => act('strike')} className={`${big} bg-amber-500/20 text-amber-900 hover:bg-amber-500/30`}>Add a strike<span className="text-[11px] font-normal">warn → pause → ban</span></button>
              <button type="button" disabled={busy || !(w?.strikes > 0)} onClick={() => act('unstrike')} className={`${big} bg-sky-500/20 text-sky-900 hover:bg-sky-500/30`}>Undo last strike<span className="text-[11px] font-normal">also lifts its pause</span></button>
              <button type="button" disabled={busy || !(w?.strikes > 0 || isHeld)} onClick={() => act('forgive')} className={`${big} bg-emerald-500/20 text-emerald-900 hover:bg-emerald-500/30`}>Forgive<span className="text-[11px] font-normal">clear all strikes</span></button>
              <div className="col-span-2 flex items-stretch gap-2 rounded-xl bg-orange-500/10 p-2">
                <label className="sr-only" htmlFor="pause-len">Pause length</label>
                <select id="pause-len" value={mins} onChange={(e) => setMins(Number(e.target.value))} className="surface-2 min-h-11 rounded-lg px-2 text-sm font-semibold">
                  {DURATIONS.map((x) => <option key={x.m} value={x.m}>{x.l}</option>)}
                </select>
                <button type="button" disabled={busy} onClick={() => act('timeout')} className="tap-box min-h-11 flex-1 rounded-lg bg-orange-500/30 px-3 text-sm font-semibold text-orange-950 hover:bg-orange-500/40 disabled:opacity-50">Pause for {DURATIONS.find((x) => x.m === mins)?.l}</button>
              </div>
              <button type="button" disabled={busy} onClick={() => act('ban')} className={`${big} bg-rose-600 text-white hover:bg-rose-700`}>Ban<span className="text-[11px] font-normal opacity-90">until you lift it</span></button>
              <button type="button" disabled={busy} onClick={() => act(w?.trusted ? 'untrust' : 'trust')} className={`${big} ${w?.trusted ? 'bg-violet-600 text-white hover:bg-violet-700' : 'bg-violet-500/20 text-violet-900 hover:bg-violet-500/30'}`}>{w?.trusted ? 'Stop trusting' : 'Trust this browser'}<span className="text-[11px] font-normal opacity-90">{w?.trusted ? 'the wall applies again' : 'never struck or held'}</span></button>
            </div>
            {done && <p className="mt-3 rounded-lg bg-emerald-500/10 px-3 py-2 text-sm text-emerald-900" role="status">✓ {done}</p>}
            <dl className="mt-3 grid gap-x-6 gap-y-1 text-sm sm:grid-cols-2">
              <div><dt className="ink-2 inline text-xs">Message: </dt><dd className="inline">{!w?.notice_at && !w?.custom ? 'none sent' : w?.notice_pending ? `Waiting since ${sec(w.notice_at)}, shown on their next message` : w?.delivered_at ? `Delivered ${sec(w.delivered_at)}` : 'sent'}</dd></div>
              <div><dt className="ink-2 inline text-xs">Blocked attempts: </dt><dd className="inline">{w?.blocked_at ? `last tried ${sec(w.blocked_at)} (so they saw the message)` : 'none yet'}</dd></div>
            </dl>
          </Card>

          <Card title="What happened to this browser" help="Newest first: strikes with the question that earned them, pauses, bans, your messages and notes, lifts, and every time it was blocked.">
            {!d.timeline?.length ? <Empty>No moderation events yet.</Empty> : (
              <ol className="space-y-2">
                {d.timeline.map((x: any, i: number) => (
                  <li key={i} className="flex flex-wrap items-baseline gap-x-3 gap-y-1 border-t border-[var(--line)] pt-2 text-sm first:border-0 first:pt-0">
                    <span className="ink-2 w-36 shrink-0 text-xs">{when(x.t)}</span>
                    <span>
                      {x.kind === 'strike' && <><Pill tone={x.by === 'you' ? 'info' : 'bad'}>{x.by === 'you' ? 'You added a strike' : `Wall strike: ${x.cat}`}</Pill> <span className="ink-2 text-xs">→ {x.action}</span></>}
                      {x.kind === 'manual' && <Pill tone={x.action === 'ban' ? 'bad' : x.action === 'timeout' ? 'warn' : 'info'}>{KIND_LABEL[x.action] ?? x.action}{x.action === 'timeout' && x.seconds ? ` (${Math.round(x.seconds / 60)} min)` : ''}</Pill>}
                      {x.kind === 'blocked' && <Pill tone="neutral">Tried to chat while {x.action === 'ban' ? 'banned' : 'paused'}</Pill>}
                      {x.kind === 'delivered' && <Pill tone="good">Message delivered</Pill>}
                      {x.kind === 'note' && <Pill tone="info">{x.action === 'flagged' ? 'You flagged it' : 'You updated the name or note'}</Pill>}
                      {x.q ? <span className="wrap-any ml-2 text-xs">“{x.q}”</span> : null}
                      {x.msg ? <span className="ink-2 wrap-any ml-2 text-xs">{x.kind === 'note' ? 'note' : 'message'}: {x.msg}</span> : null}
                      {x.name ? <span className="ink-2 ml-2 text-xs">name: {x.name}</span> : null}
                    </span>
                  </li>
                ))}
              </ol>
            )}
          </Card>

          <Card title="Your private note">
            <div className="flex flex-wrap items-center gap-2">
              <label className="sr-only" htmlFor="flag-note">Note</label>
              <input id="flag-note" value={note} maxLength={200} onChange={(e) => setNote(e.target.value)} placeholder="Why is this one on the list?" className="surface-2 min-h-11 min-w-0 flex-1 rounded-xl px-3 py-2 text-sm" />
              <button type="button" disabled={busy} onClick={() => saveProfile(true, 'Flagged and note saved.')} className="tap-box min-h-11 rounded-xl bg-brand-900 px-4 py-2 text-sm font-semibold text-white hover:bg-brand-700 disabled:opacity-50">{d.flagged ? 'Update note' : 'Flag'}</button>
              {d.flagged && <button type="button" disabled={busy} onClick={() => saveProfile(false, 'Unflagged.')} className="tap-box min-h-11 rounded-xl px-4 py-2 text-sm font-semibold underline">Unflag</button>}
              {!d.flagged && note !== (d.note || '') && <button type="button" disabled={busy} onClick={() => saveProfile(false, 'Note saved.')} className="tap-box min-h-11 rounded-xl px-4 py-2 text-sm font-semibold underline">Save note only</button>}
            </div>
            <p className="ink-2 mt-2 text-xs">Flagged browsers stay on the Watch list and are held first when capacity runs low.</p>
            {Object.keys(d.guard_hits).length > 0 && <p className="ink-2 mt-1 text-xs">Caught by the safety rules: {Object.entries(d.guard_hits).map(([k, n]) => `${k} ×${n}`).join(', ')}</p>}
          </Card>

          <Card title="Every question and the answer it got" help={d.note_privacy}>
            {d.truncated && <p className="ink-2 mb-2 text-xs">Showing the most recent {d.log.length}.</p>}
            {!d.log.length ? <Empty>No questions in this range.</Empty> : (
              <ol className="space-y-3">
                {[...d.log].reverse().map((r: any, i: number) => (
                  <li key={i} className="border-t border-[var(--line)] pt-3 first:border-0 first:pt-0">
                    <p className="ink-2 flex flex-wrap items-center gap-2 text-xs">{when(r.t)}{r.guard_label && <Pill tone="bad">{r.guard_label}</Pill>}{r.refused && <Pill tone="warn">refused</Pill>}{r.degraded && <Pill tone="warn">degraded</Pill>}
                      <span>{r.route ?? ''}{r.model ? ` · ${r.model}` : ''}{r.tokens ? ` · ${fmtInt(r.tokens)} tokens` : ''}</span>
                      <button type="button" disabled={busy} onClick={() => strikeFor(r.q)} className="tap-box ml-auto rounded-lg px-2 py-1 text-xs font-semibold underline disabled:opacity-50">Strike for this</button></p>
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
