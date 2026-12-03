'use client';

import { useCallback, useEffect, useState } from 'react';
import { Card, fmtInt, fmtPct, Meter, Pill } from './ui';
import { Overview, type Ctx } from './sections';
import { OPEN_KEY } from './watch';

/* eslint-disable @typescript-eslint/no-explicit-any */
// The Overview tab as a hub: what needs attention right now (Groq limit, suspicious browsers, the wall, answers to review, errors), then the usage numbers.

type Item = { tone: 'bad' | 'warn' | 'info' | 'good'; title: string; detail?: string; tab?: string; cta?: string };
const TONE_BAR: Record<string, string> = { bad: 'border-rose-500', warn: 'border-amber-500', info: 'border-brand-700', good: 'border-emerald-500' };

export function Hub(ctx: Ctx) {
  const { m, api, days, aud, go } = ctx;
  const [watch, setWatch] = useState<any>(null);
  const [flagged, setFlagged] = useState<number | null>(null);
  const [wErr, setWErr] = useState(false);
  const load = useCallback(async () => {
    try { setWatch(await api('/api/metrics/watch?days=7')); setWErr(false); } catch { setWErr(true); }
    try { const f = await api(`/api/metrics/flagged?days=${days}&aud=${aud}`); setFlagged(f.total_main ?? 0); } catch { setFlagged(null); }
  }, [api, days, aud]);
  useEffect(() => { load(); }, [load]);

  const g = m.groq;
  const c = m.kpis.cur;
  const browsers: any[] = watch?.browsers ?? [];
  const high = browsers.filter((b) => b.level === 'high' && !(b.wall && b.wall.state !== 'ok'));
  const wallAll: any[] = [...browsers.map((b) => b.wall).filter(Boolean), ...(watch?.wall_only ?? [])];
  const paused = wallAll.filter((x) => x.state === 'timeout').length;
  const banned = wallAll.filter((x) => x.state === 'ban').length;
  const waiting = wallAll.filter((x) => x.notice_pending).length;
  const reserve = watch?.quota && watch.quota.pool_pct >= watch.quota.reserve_at;
  const worst = g?.models?.length ? [...g.models].sort((a: any, b: any) => (b.pct ?? 0) - (a.pct ?? 0))[0] : null;
  const degradedRate = c.chats ? c.degraded / c.chats : 0;

  const items: Item[] = [];
  if (g && g.level !== 'ok') items.push({ tone: g.level === 'degraded' ? 'bad' : 'warn', title: 'Groq limit', detail: g.headline, tab: 'groq', cta: 'Open Groq limit' });
  else if (worst && (worst.pct ?? 0) >= 0.8) items.push({ tone: 'warn', title: `${worst.model} is at ${fmtPct(worst.pct)} of its daily limit`, detail: worst.exhaust_eta ? 'At the current pace it runs out within 24 hours.' : undefined, tab: 'groq', cta: 'Open Groq limit' });
  if (reserve) items.push({ tone: 'warn', title: 'Reserve mode is on', detail: 'Capacity is nearly used, so only light users in good standing get model answers.', tab: 'watch', cta: 'Open Watch list' });
  if (high.length) items.push({ tone: 'bad', title: `${high.length} browser${high.length === 1 ? '' : 's'} on high watch, no action taken yet`, detail: high.slice(0, 3).map((b) => `${b.id} (${fmtInt(b.questions)} questions, ${fmtInt(b.tokens)} tokens)`).join(' · '), tab: 'watch', cta: 'Review them' });
  if (paused || banned) items.push({ tone: 'info', title: `${banned} banned, ${paused} paused right now`, tab: 'watch', cta: 'Open Watch list' });
  if (waiting) items.push({ tone: 'info', title: `${waiting} message${waiting === 1 ? '' : 's'} waiting to be delivered`, detail: 'They are shown when the person next sends a message.', tab: 'watch', cta: 'Open Watch list' });
  if (flagged) items.push({ tone: 'warn', title: `${flagged} answer${flagged === 1 ? '' : 's'} flagged or rated down`, tab: 'quality', cta: 'Review answers' });
  if (c.chats >= 20 && degradedRate >= 0.1) items.push({ tone: 'warn', title: `${fmtPct(degradedRate)} of answers were degraded`, detail: 'The model was unavailable and a facts-and-links reply was shown.', tab: 'system', cta: 'Open System' });
  if (wErr) items.push({ tone: 'info', title: 'The watch list could not be loaded', detail: 'Everything else on this page is current.' });
  if (!items.length) items.push({ tone: 'good', title: 'Nothing needs attention', detail: 'Groq limit is fine, nobody is on high watch, no answers to review.' });

  return (
    <div className="space-y-4">
      <Card title="Needs attention">
        <ul className="space-y-2">
          {items.map((it, i) => (
            <li key={i} className={`flex flex-wrap items-center justify-between gap-3 rounded-xl border-l-4 px-4 py-3 ${TONE_BAR[it.tone]} surface-2`}>
              <div className="min-w-0">
                <p className="text-sm font-semibold">{it.title}</p>
                {it.detail && <p className="ink-2 text-xs">{it.detail}</p>}
              </div>
              {it.tab && go && <button type="button" onClick={() => go(it.tab!)} className="tap-box min-h-11 rounded-xl bg-brand-900 px-4 py-2 text-sm font-semibold text-white hover:bg-brand-700">{it.cta ?? 'Open'} →</button>}
            </li>
          ))}
        </ul>
      </Card>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="Groq free plan, last 24 hours" right={go && <button type="button" onClick={() => go('groq')} className="tap-box rounded-lg px-2 py-1 text-xs font-semibold underline">Details</button>}>
          {!g || !g.models.length ? <p className="ink-2 text-sm">No answers with token counts in the last 24 hours.</p> : (
            <ul className="space-y-3">
              {g.models.map((x: any) => (
                <li key={x.model}>
                  <div className="mb-1 flex items-baseline justify-between gap-2 text-sm"><span className="font-semibold">{x.model}</span><span className="tabular-nums">{fmtPct(x.pct ?? 0)} <span className="ink-2 text-xs">({fmtInt(x.tokens_24h)} / {fmtInt(x.cap)})</span></span></div>
                  <Meter value={x.tokens_24h} max={x.cap} label={`${x.model} daily tokens used`} />
                  <p className="ink-2 mt-1 text-xs">{x.answers_left == null ? '' : `About ${fmtInt(x.answers_left)} answers left`}{x.cutoffs_24h ? ` · ${x.cutoffs_24h} cut-offs` : ''}{x.exhaust_eta ? ' · runs out within 24h at this pace' : ''}</p>
                </li>
              ))}
            </ul>
          )}
          {g && <p className="mt-3"><Pill tone={g.level === 'ok' ? 'good' : g.level === 'degraded' ? 'bad' : 'warn'}>{g.level === 'ok' ? 'No cut-offs lately' : g.level === 'degraded' ? 'Degraded' : g.level === 'fallback' ? 'Using backup models' : 'Getting close'}</Pill> <span className="ink-2 text-xs">{g.cutoffs_24h} cut-offs in 24h</span></p>}
        </Card>

        <Card title="Concerns" right={go && <button type="button" onClick={() => go('watch')} className="tap-box rounded-lg px-2 py-1 text-xs font-semibold underline">Watch list</button>}>
          {watch?.quota && (
            <p className="mb-3 text-sm">Daily capacity used: <strong>{fmtPct(watch.quota.pool_pct)}</strong> <span className="ink-2 text-xs">· reserve starts at {fmtPct(watch.quota.reserve_at)} · {banned} banned · {paused} paused</span></p>
          )}
          {!browsers.length ? <p className="ink-2 text-sm">{watch ? 'No browser stands out this week.' : 'Loading…'}</p> : (
            <ul className="space-y-2">
              {browsers.slice(0, 5).map((b) => (
                <li key={b.id} className="flex flex-wrap items-center justify-between gap-2">
                  <div className="min-w-0 text-sm">
                    <Pill tone={b.level === 'high' ? 'bad' : b.level === 'watch' ? 'warn' : 'info'}>{b.level}</Pill>{' '}
                    {b.wall && b.wall.state !== 'ok' && <Pill tone={b.wall.state === 'ban' ? 'bad' : 'warn'}>{b.wall.state === 'ban' ? 'banned' : 'paused'}</Pill>}{' '}
                    {b.name && <strong className="text-sm">{b.name} </strong>}<span className="ink-2 text-xs">{fmtInt(b.questions)} questions · {fmtInt(b.tokens)} tokens · score {b.score}</span>
                  </div>
                  {go && <button type="button" onClick={() => { try { sessionStorage.setItem(OPEN_KEY, b.id); } catch {} go('watch'); }} className="tap-box min-h-11 rounded-xl bg-brand-900 px-4 py-2 text-sm font-semibold text-white hover:bg-brand-700">View history →</button>}
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>

      <h2 className="pt-2 text-sm font-semibold">Usage</h2>
      <Overview {...ctx} />
    </div>
  );
}
