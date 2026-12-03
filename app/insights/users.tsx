'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { Card, Empty, fmtInt, fmtPct, Kpi, Notice, Pill, ago } from './ui';
import type { Ctx } from './sections';
import { Detail, held, WallPill, when } from './moderate';
import { OPEN_KEY } from './watch';

/* eslint-disable @typescript-eslint/no-explicit-any */
// Everyone who used the assistant, not just suspicious browsers: find a person by the name you gave them, see who is paused, and act without opening anything.

type Row = any;
const FILTERS = [
  { id: 'all', label: 'Everyone' },
  { id: 'held', label: 'Paused or banned' },
  { id: 'attention', label: 'Needs a look' },
  { id: 'named', label: 'Named' },
  { id: 'flagged', label: 'Flagged' },
  { id: 'trusted', label: 'Trusted' },
  { id: 'recent', label: 'Active in the last hour' },
] as const;
const SORTS = [
  { id: 'last', label: 'Last seen' }, { id: 'questions', label: 'Most questions' }, { id: 'tokens', label: 'Most tokens' },
  { id: 'strikes', label: 'Most strikes' }, { id: 'score', label: 'Highest watch score' },
] as const;
type FilterId = (typeof FILTERS)[number]['id'];
type SortId = (typeof SORTS)[number]['id'];

export function Users({ api, days }: Ctx) {
  const [u, setU] = useState<any>(null);
  const [err, setErr] = useState('');
  const [open, setOpen] = useState<string | null>(() => { try { const v = sessionStorage.getItem(OPEN_KEY); if (v) sessionStorage.removeItem(OPEN_KEY); return v; } catch { return null; } });
  const [filter, setFilter] = useState<FilterId>('all');
  const [sort, setSort] = useState<SortId>('last');
  const [q, setQ] = useState('');
  const [busyId, setBusyId] = useState('');
  const [renaming, setRenaming] = useState<string | null>(null);
  const [nameDraft, setNameDraft] = useState('');
  const [flash, setFlash] = useState('');
  const range = days || 30;
  const load = useCallback(async () => { try { setU(await api(`/api/metrics/users?days=${range}`)); setErr(''); } catch (e: any) { setErr(e.message || 'Could not load.'); } }, [api, range]);
  useEffect(() => { load(); }, [load]);

  const rows: Row[] = useMemo(() => {
    if (!u) return [];
    const seen = new Set<string>((u.browsers || []).map((b: Row) => b.id));
    const extra = (u.wall_only || []).filter((x: Row) => !seen.has(x.id)).map((x: Row) => ({ id: x.id, name: '', note: '', flagged: false, level: 'normal', score: 0, questions: 0, tokens: 0, last: null, last_q: '', wall: x, signals: { guard: {} } }));
    return [...u.browsers, ...extra];
  }, [u]);

  const now = Date.now();
  const list = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const f = rows.filter((r) => {
      if (needle && !`${r.name} ${r.note} ${r.id} ${r.last_q}`.toLowerCase().includes(needle)) return false;
      switch (filter) {
        case 'held': return held(r.wall);
        case 'attention': return r.level === 'high' || r.level === 'watch' || (r.wall?.strikes ?? 0) > 0;
        case 'named': return !!r.name;
        case 'flagged': return r.flagged;
        case 'trusted': return !!r.wall?.trusted;
        case 'recent': return !!r.last && now - new Date(r.last).getTime() < 3600_000;
        default: return true;
      }
    });
    const key: Record<SortId, (r: Row) => number> = {
      last: (r) => (r.last ? new Date(r.last).getTime() : 0), questions: (r) => r.questions, tokens: (r) => r.tokens, strikes: (r) => r.wall?.strikes ?? 0, score: (r) => r.score,
    };
    return [...f].sort((a, b) => key[sort](b) - key[sort](a));
  }, [rows, filter, sort, q, now]);

  const counts = useMemo(() => ({
    held: rows.filter((r) => held(r.wall)).length, named: rows.filter((r) => r.name).length, trusted: rows.filter((r) => r.wall?.trusted).length,
    recent: rows.filter((r) => r.last && now - new Date(r.last).getTime() < 3600_000).length,
  }), [rows, now]);

  const quick = async (id: string, action: string, label: string) => {
    setBusyId(id); setFlash(''); setErr('');
    try { await api('/api/metrics/watch-wall', { method: 'POST', body: JSON.stringify({ id, action, message: '' }) }); setFlash(label); await load(); }
    catch (e: any) { setErr(e.message || 'Could not save.'); }
    setBusyId('');
  };
  const saveName = async (r: Row) => {
    setBusyId(r.id); setErr('');
    try { await api('/api/metrics/watch-flag', { method: 'POST', body: JSON.stringify({ id: r.id, flag: !!r.flagged, note: r.note || '', name: nameDraft }) }); setRenaming(null); setFlash(`Saved the name for ${r.id}.`); await load(); }
    catch (e: any) { setErr(e.message || 'Could not save.'); }
    setBusyId('');
  };

  if (open) return <Detail id={open} days={range} api={api} onBack={() => { setOpen(null); load(); }} />;
  if (!u && !err) return <Empty>Loading…</Empty>;
  const btn = 'tap-box min-h-11 rounded-xl px-4 py-2 text-sm font-semibold disabled:opacity-50';
  return (
    <div className="space-y-4">
      {err && <Notice tone="warn">{err}</Notice>}
      {u && (
        <>
          <div className="grid gap-3 sm:grid-cols-4">
            <Kpi label="Browsers seen" value={fmtInt(u.considered)} sub={`in the last ${range} days`} />
            <Kpi label="Paused or banned now" value={fmtInt(counts.held)} sub={counts.held ? 'unpause from the list below' : 'nobody'} />
            <Kpi label="Active in the last hour" value={fmtInt(counts.recent)} />
            <Kpi label="Named / trusted" value={`${counts.named} / ${counts.trusted}`} sub="names only you can see" />
          </div>

          <Card title="Find and moderate people" help="Everyone who asked something in the range, newest first. Give a browser a name once and it shows here, on the Watch list and on the Overview. Open one to see every question, pause it for a chosen time, undo a strike, trust it or ban it.">
            <div className="flex flex-wrap items-center gap-2">
              <label className="sr-only" htmlFor="u-search">Search by name, note, id or question</label>
              <input id="u-search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search a name, note, id or something they asked" className="surface-2 min-h-11 min-w-0 flex-1 rounded-xl px-3 py-2 text-sm" />
              <label className="sr-only" htmlFor="u-sort">Sort by</label>
              <select id="u-sort" value={sort} onChange={(e) => setSort(e.target.value as SortId)} className="surface-2 min-h-11 rounded-xl px-3 text-sm font-semibold">
                {SORTS.map((s) => <option key={s.id} value={s.id}>Sort: {s.label}</option>)}
              </select>
            </div>
            <div className="mt-3 flex flex-wrap gap-2" role="group" aria-label="Filter">
              {FILTERS.map((f) => (
                <button key={f.id} type="button" aria-pressed={filter === f.id} onClick={() => setFilter(f.id)}
                  className={`tap-box min-h-11 rounded-full px-4 py-1.5 text-sm font-semibold ${filter === f.id ? 'bg-brand-900 text-white' : 'surface-2 ink-2 hover:bg-[var(--line)]'}`}>
                  {f.label}{f.id === 'held' && counts.held ? ` (${counts.held})` : ''}
                </button>
              ))}
            </div>
            {flash && <p className="mt-3 rounded-lg bg-emerald-500/10 px-3 py-2 text-sm text-emerald-900" role="status">✓ {flash}</p>}
            <p className="ink-2 mt-3 text-xs" aria-live="polite">{list.length} of {rows.length} shown.{u.truncated_source ? ' The loaded window was truncated; very old activity may be missing.' : ''}</p>

            {!list.length ? <Empty>Nobody matches.</Empty> : (
              <ul className="mt-2 divide-y divide-[var(--line)]">
                {list.map((r) => {
                  const w = r.wall;
                  const isHeld = held(w);
                  const guard = Object.entries(r.signals?.guard ?? {}).map(([k, n]) => `${u.labels?.[k] ?? k} ×${n}`);
                  return (
                    <li key={r.id} className="py-3">
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            {renaming === r.id ? (
                              <>
                                <label className="sr-only" htmlFor={`n-${r.id}`}>Name for {r.id}</label>
                                <input id={`n-${r.id}`} autoFocus value={nameDraft} maxLength={60} onChange={(e) => setNameDraft(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') saveName(r); if (e.key === 'Escape') setRenaming(null); }}
                                  placeholder="A name only you see" className="surface-2 min-h-11 w-56 rounded-xl px-3 py-2 text-sm" />
                                <button type="button" disabled={busyId === r.id} onClick={() => saveName(r)} className={`${btn} bg-brand-900 text-white hover:bg-brand-700`}>Save</button>
                                <button type="button" onClick={() => setRenaming(null)} className={`${btn} underline`}>Cancel</button>
                              </>
                            ) : (
                              <>
                                <strong className="text-sm">{r.name || <span className="ink-2 font-normal">Unnamed</span>}</strong>
                                <code className="ink-2 rounded px-1 text-[11px]">{r.id}</code>
                                <button type="button" onClick={() => { setRenaming(r.id); setNameDraft(r.name || ''); }} className="tap-box rounded-lg px-2 py-1 text-xs font-semibold underline">{r.name ? 'Rename' : 'Add a name'}</button>
                              </>
                            )}
                          </div>
                          <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
                            <WallPill w={w ?? { state: 'ok', strikes: 0 }} />
                            {r.flagged && <Pill tone="info">Flagged</Pill>}
                            {(r.level === 'high' || r.level === 'watch') && <Pill tone={r.level === 'high' ? 'bad' : 'warn'}>{r.level === 'high' ? 'High watch' : 'Watch'}</Pill>}
                            <span className="ink-2">{fmtInt(r.questions)} questions · {fmtInt(r.tokens)} tokens{u.total_tokens ? ` (${fmtPct(r.tokens / u.total_tokens)})` : ''} · last seen {r.last ? `${when(r.last)} (${ago(r.last)})` : '—'}</span>
                          </p>
                          {r.note && <p className="ink-2 mt-1 text-xs"><em>Note: {r.note}</em></p>}
                          {guard.length > 0 && <p className="ink-2 mt-1 text-xs">Caught: {guard.join(' · ')}</p>}
                          {r.last_q && <p className="ink-2 wrap-any mt-1 text-xs">Last asked: “{r.last_q}”</p>}
                        </div>
                        <div className="flex flex-wrap items-center gap-2">
                          {isHeld && <button type="button" disabled={busyId === r.id} onClick={() => quick(r.id, 'lift', `${r.name || r.id} is unpaused.`)} className={`${btn} bg-emerald-600 text-white hover:bg-emerald-700`}>{w.state === 'ban' ? 'Unban' : 'Unpause'}</button>}
                          <button type="button" onClick={() => setOpen(r.id)} className={`${btn} bg-brand-900 text-white hover:bg-brand-700`}>Open &amp; moderate →</button>
                        </div>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </Card>
        </>
      )}
    </div>
  );
}
