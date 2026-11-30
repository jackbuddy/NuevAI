'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowUp, CalendarPlus, ChevronDown, ChevronLeft, ChevronRight, Clock, MapPin, MessageCircle, Search, SlidersHorizontal, Star, X, CalendarX2, Home, Plane } from 'lucide-react';
import { CATEGORIES, CalEvent, DayInfo, appliesToCampus, cancelsClasses, catMeta, dayBadge, dayHeadline, downloadIcs, iso, onDay, parseISO, timeLabel, todayLA } from '@/lib/calendar';
import { loadCampus, type Campus } from '@/lib/chat';
import { track } from '@/lib/analytics';
import { Followed, getFollows, onFollowsChange, toggleFollow } from '@/lib/visit';
import { parseTeam, type Team } from '@/lib/ux-logic';

type View = 'month' | 'agenda';
// the same team is written two ways by different sources ("US Boys Basketball Varsity" / "US Boys Varsity Basketball"): compare word sets
const canon = (k: string) => k.split(' ').filter(Boolean).sort().join(' ');
const PREFS_KEY = 'nuevai.cal.prefs';   // browser-only: the filters you last used, so the calendar stays the way you set it

export function CalendarView({ onAsk }: { onAsk: (q: string) => void }) {
  // "today" is the day on campus (America/Los_Angeles), not the visitor's device clock
  const [todayIso, setTodayIso] = useState(todayLA);
  const [cursor, setCursor] = useState(() => { const d = parseISO(todayLA()); return new Date(d.getFullYear(), d.getMonth(), 1); });
  const detailRef = useRef<HTMLElement>(null);
  const topRef = useRef<HTMLDivElement>(null);
  useEffect(() => {   // keep "today" right if the tab stays open past midnight
    const t = setInterval(() => setTodayIso((p) => { const n = todayLA(); return n === p ? p : n; }), 60_000);
    const vis = () => setTodayIso(todayLA());
    document.addEventListener('visibilitychange', vis);
    return () => { clearInterval(t); document.removeEventListener('visibilitychange', vis); };
  }, []);
  const [view, setView] = useState<View>('month');
  const [cats, setCats] = useState<Set<string>>(new Set());
  const [q, setQ] = useState('');
  const [practices, setPractices] = useState(false);
  const [filtersOpen, setFiltersOpen] = useState(false);   // phones: search, categories and practices fold away so the month is the first thing on screen
  const [selected, setSelected] = useState<string>(todayIso);
  const [events, setEvents] = useState<CalEvent[]>([]);
  const [days, setDays] = useState<Record<string, DayInfo>>({});      // the master schedule's record per date: A/B/A'/B' day, no classes, special bell schedule
  const [state, setState] = useState<'loading' | 'ok' | 'error'>('loading');
  // the campus preference (set in Chat > Preferences, browser-only): San Mateo = Upper School, Hillsborough = Lower/Middle School.
  // By default the calendar hides events that are only for the other campus's divisions; one checkbox shows them.
  const [campus, setCampus] = useState<Campus | null>(null);
  const [otherCampus, setOtherCampus] = useState(false);
  useEffect(() => {
    const read = () => setCampus(loadCampus());
    read();
    window.addEventListener('nuevai:campus', read);
    window.addEventListener('storage', read);
    return () => { window.removeEventListener('nuevai:campus', read); window.removeEventListener('storage', read); };
  }, []);
  const [follows, setFollows] = useState<Followed[]>([]);
  useEffect(() => { setFollows(getFollows()); return onFollowsChange(() => setFollows([...getFollows()])); }, []);
  const followKeys = useMemo(() => new Set(follows.map((f) => canon(f.key))), [follows]);
  const toggleTeam = (t: Pick<Team, 'key' | 'label'>) => toggleFollow(follows.find((f) => canon(f.key) === canon(t.key)) ?? t);
  const [onlyMine, setOnlyMine] = useState(false);      // hide other teams' games (school-wide events stay)
  const [homeOnly, setHomeOnly] = useState(false);      // hide away games
  const [teamsOpen, setTeamsOpen] = useState(false);
  const [teamQ, setTeamQ] = useState('');
  const teamsRef = useRef<HTMLDivElement>(null);
  useEffect(() => {      // the team picker closes on Escape or a tap outside it
    if (!teamsOpen) return;
    const away = (e: Event) => { if (teamsRef.current && !teamsRef.current.contains(e.target as Node)) setTeamsOpen(false); };
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') setTeamsOpen(false); };
    document.addEventListener('pointerdown', away); document.addEventListener('keydown', key);
    return () => { document.removeEventListener('pointerdown', away); document.removeEventListener('keydown', key); };
  }, [teamsOpen]);
  useEffect(() => {
    try {
      const p = JSON.parse(localStorage.getItem(PREFS_KEY) ?? '{}');
      if (p.practices) setPractices(true);
      if (p.onlyMine) setOnlyMine(true);
      if (p.homeOnly) setHomeOnly(true);
      if (Array.isArray(p.cats)) setCats(new Set(p.cats.filter((x: unknown) => typeof x === 'string')));
    } catch {}
  }, []);
  useEffect(() => { try { localStorage.setItem(PREFS_KEY, JSON.stringify({ practices, onlyMine, homeOnly, cats: [...cats] })); } catch {} }, [practices, onlyMine, homeOnly, cats]);

  const grid = useMemo(() => {
    const first = new Date(cursor);
    const start = new Date(first); start.setDate(1 - first.getDay());
    const days: Date[] = [];
    for (let i = 0; i < 42; i++) { const d = new Date(start); d.setDate(start.getDate() + i); days.push(d); }
    return days;
  }, [cursor]);

  const loadSeq = useRef(0);
  const load = useCallback(() => {
    const seq = ++loadSeq.current;          // ignore answers that arrive after the visitor moved on
    setState('loading');
    const from = iso(grid[0]), to = iso(grid[41]);
    fetch(`/api/calendar?from=${from}&to=${to}&limit=600`)
      .then((r) => { if (!r.ok) throw new Error(String(r.status)); return r.json(); })
      .then((j) => { if (seq === loadSeq.current) { setEvents(j.events ?? []); setDays(j.days ?? {}); setState('ok'); } })
      .catch(() => { if (seq === loadSeq.current) setState('error'); });
  }, [grid]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => { track('calendar_month', { month: iso(cursor).slice(0, 7), view }); }, [cursor, view]);

  const filtered = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return events.filter((e) =>
      (practices || e.kind !== 'practice') &&
      (otherCampus || appliesToCampus(e, campus)) &&
      (!onlyMine || followKeys.size === 0 || e.category !== 'athletics' || isMine(e, followKeys)) &&
      !(homeOnly && e.kind === 'game' && e.home_away === 'away') &&
      (cats.size === 0 || cats.has(e.category)) &&
      (!needle || e.summary.toLowerCase().includes(needle) || (e.location ?? '').toLowerCase().includes(needle)));
  }, [events, cats, q, practices, campus, otherCampus, onlyMine, homeOnly, followKeys]);

  // the master schedule is the Upper School's; a Hillsborough viewer sees the whole-school and LS/MS events but no A/B badges
  const showDays = campus !== 'hillsborough';
  const noClasses = useCallback((k: string) =>
    (showDays && days[k]?.kind === 'no_classes') || events.some((e) => onDay(e, k) && cancelsClasses(e, campus)), [days, events, campus, showDays]);
  const hiddenOther = useMemo(() => !!campus && !otherCampus ? events.filter((e) => !appliesToCampus(e, campus) && (practices || e.kind !== 'practice')).length : 0, [events, campus, otherCampus, practices]);

  const byDay = useMemo(() => {
    const m = new Map<string, CalEvent[]>();
    for (const d of grid) { const k = iso(d); const list = filtered.filter((e) => onDay(e, k)); if (list.length) m.set(k, list); }
    return m;
  }, [grid, filtered]);

  // teams that appear on the loaded months (for this campus unless the other campus is shown), and the next games of the ones you follow
  const teams = useMemo(() => {
    const m = new Map<string, Team>();
    for (const e of events) {
      if (e.category !== 'athletics' || !(otherCampus || appliesToCampus(e, campus))) continue;
      const t = parseTeam(e.summary);
      if (t && t.label.includes(' ') && !m.has(canon(t.key))) m.set(canon(t.key), t);
    }
    return [...m.values()].sort((a, b) => a.label.localeCompare(b.label));
  }, [events, campus, otherCampus]);
  const teamHits = useMemo(() => { const n = teamQ.trim().toLowerCase(); return n ? teams.filter((t) => t.label.toLowerCase().includes(n)) : teams; }, [teams, teamQ]);
  const nextGames = useMemo(() => followKeys.size === 0 ? [] :
    events.filter((e) => e.kind === 'game' && e.event_date >= todayIso && isMine(e, followKeys) && (otherCampus || appliesToCampus(e, campus))).slice(0, 3), [events, followKeys, todayIso, campus, otherCampus]);

  const monthLabel = cursor.toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
  const move = (delta: number) => {
    const c = new Date(cursor.getFullYear(), cursor.getMonth() + delta, 1);
    setCursor(c);
    setSelected(iso(c).slice(0, 7) === todayIso.slice(0, 7) ? todayIso : iso(c));   // the detail panel always shows a day of the month on screen
    track('calendar_nav', { delta });
  };
  const goToday = () => { const d = parseISO(todayIso); setCursor(new Date(d.getFullYear(), d.getMonth(), 1)); setSelected(todayIso); track('calendar_today'); };
  const pick = (k: string, n: number) => {
    setSelected(k); track('calendar_day', { day: k, events: n });
    if (typeof matchMedia === 'function' && !matchMedia('(min-width: 1024px)').matches) setTimeout(() => detailRef.current?.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'nearest' }), 0);
  };
  const toggleCat = (id: string) => { setCats((s) => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); track('calendar_filter', { category: id, on: n.has(id) }); return n; }); };

  const dayEvents = byDay.get(selected) ?? [];
  const agendaDays = [...byDay.entries()].filter(([k]) => parseISO(k).getMonth() === cursor.getMonth() && (k.slice(0, 7) !== todayIso.slice(0, 7) || k >= todayIso));

  return (
    <div className="scroll-thin min-h-0 flex-1 overflow-y-auto bg-gradient-to-b from-brand-50 via-white to-white">
      <div className="mx-auto w-full max-w-6xl px-4 pb-10 pt-6 md:px-6">
        <div ref={topRef} className="mb-5 flex scroll-mt-4 flex-wrap items-end justify-between gap-3">
          <div>
            <p className="text-sm font-medium text-brand-600">School calendar</p>
            <h2 aria-live="polite" className="text-3xl font-bold tracking-tight text-brand-900 md:text-4xl">{monthLabel}</h2>
          </div>
          <div className="flex items-center gap-2">
            <div role="group" aria-label="Calendar view" className="surface flex rounded-full p-0.5 text-xs font-semibold">
              {(['month', 'agenda'] as View[]).map((v) => (
                <button key={v} onClick={() => setView(v)} aria-pressed={view === v} className={`tap-box rounded-full px-3.5 py-1.5 capitalize transition ${view === v ? 'bg-brand-900 text-white' : 'ink-2'}`}>{v}</button>
              ))}
            </div>
            <button onClick={goToday} className="surface tap-box rounded-full px-3.5 py-2 text-xs font-semibold hover:bg-[var(--surface-2)]">Today</button>
            <div className="surface flex rounded-full">
              <button aria-label="Previous month" onClick={() => move(-1)} className="tap-box h-8 w-8 rounded-l-full hover:bg-[var(--surface-2)]"><ChevronLeft className="h-4 w-4" aria-hidden /></button>
              <button aria-label="Next month" onClick={() => move(1)} className="tap-box h-8 w-8 rounded-r-full hover:bg-[var(--surface-2)]"><ChevronRight className="h-4 w-4" aria-hidden /></button>
            </div>
          </div>
        </div>

        {(() => {
          const active = cats.size + (q.trim() ? 1 : 0) + (practices ? 1 : 0) + (otherCampus ? 1 : 0) + (onlyMine ? 1 : 0) + (homeOnly ? 1 : 0);
          return (
            <div className="mb-3 flex items-center gap-2 sm:hidden">
              <button type="button" onClick={() => { setFiltersOpen((o) => !o); track('calendar_filters_toggle', { open: !filtersOpen }); }} aria-expanded={filtersOpen} aria-controls="cal-filters"
                      className="surface tap-h inline-flex items-center gap-2 rounded-full px-4 py-2 text-[13px] font-semibold text-brand-800">
                <SlidersHorizontal className="h-4 w-4" aria-hidden />Filters{active > 0 && <span className="grid h-5 min-w-5 place-items-center rounded-full bg-brand-900 px-1 text-[11px] font-bold text-white">{active}</span>}
              </button>
              {active > 0 && <button type="button" onClick={() => { setCats(new Set()); setQ(''); setPractices(false); setOtherCampus(false); setOnlyMine(false); setHomeOnly(false); }} className="tap-h px-2 text-[13px] font-semibold text-brand-600">Clear</button>}
            </div>
          );
        })()}
        <div id="cal-filters" className={`${filtersOpen ? 'flex' : 'hidden'} mb-4 flex-wrap items-center gap-2 sm:flex`}>
          <div className="surface tap-h flex min-w-[12rem] flex-1 items-center gap-2 rounded-full px-3.5 py-2 transition focus-within:border-brand-400 focus-within:ring-4 focus-within:ring-brand-500/10 sm:max-w-xs">
            <Search className="ink-2 h-4 w-4 shrink-0" aria-hidden />
            <input value={q} onChange={(e) => setQ(e.target.value)} onBlur={() => q && track('calendar_search', { q: q.slice(0, 40) })} placeholder="Search events or places" aria-label="Search events" type="search" enterKeyHint="search"
                   className="bare tap-h w-full min-w-0 bg-transparent text-base outline-none sm:text-sm placeholder:text-[var(--ink-2)]" />
            {q && <button aria-label="Clear search" onClick={() => setQ('')} className="tap-box -mr-2 rounded-full"><X className="h-3.5 w-3.5" aria-hidden /></button>}
          </div>
          <div role="group" aria-label="Filter by category" className="no-scrollbar -mx-1 flex gap-1.5 overflow-x-auto px-1">
            {CATEGORIES.filter((c) => c.id !== 'other').map((c) => {
              const on = cats.has(c.id);
              return (
                <button key={c.id} onClick={() => toggleCat(c.id)} aria-pressed={on}
                        className={`tap-h flex shrink-0 items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-semibold transition ${on ? `border-transparent ${c.chip} ring-1 ring-current` : 'surface ink-2 hover:bg-[var(--surface-2)]'}`}>
                  <span aria-hidden className={`h-2 w-2 rounded-full ${c.dot}`} />{c.label}
                </button>
              );
            })}
          </div>
          <label className="ink-2 tap-h ml-auto flex cursor-pointer items-center gap-2 text-xs font-medium">
            <input type="checkbox" checked={practices} onChange={(e) => { setPractices(e.target.checked); track('calendar_practices', { on: e.target.checked }); }} className="h-4 w-4 accent-[var(--color-brand-600)]" />
            Show practices
          </label>
          <label className="ink-2 tap-h flex cursor-pointer items-center gap-2 text-xs font-medium">
            <input type="checkbox" checked={homeOnly} onChange={(e) => { setHomeOnly(e.target.checked); track('calendar_home_only', { on: e.target.checked }); }} className="h-4 w-4 accent-[var(--color-brand-600)]" />
            Home games only
          </label>
          {campus && (hiddenOther > 0 || otherCampus) && (
            <label className="ink-2 tap-h flex cursor-pointer items-center gap-2 text-xs font-medium">
              <input type="checkbox" checked={otherCampus} onChange={(e) => { setOtherCampus(e.target.checked); track('calendar_other_campus', { on: e.target.checked, campus }); }} className="h-4 w-4 accent-[var(--color-brand-600)]" />
              {campus === 'san_mateo' ? 'Include Lower/Middle School events' : 'Include Upper School events'}{!otherCampus && hiddenOther > 0 ? ` (${hiddenOther})` : ''}
            </label>
          )}
        </div>

        <div ref={teamsRef} className={`${filtersOpen ? 'block' : 'hidden'} relative mb-4 sm:block`}>
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" onClick={() => { setTeamsOpen((o) => !o); track('calendar_teams_toggle', { open: !teamsOpen }); }} aria-expanded={teamsOpen} aria-controls="cal-teams"
                    className={`tap-h inline-flex items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-xs font-semibold transition ${follows.length ? 'border-amber-300 bg-amber-50 text-amber-900' : 'surface text-brand-800 hover:bg-[var(--surface-2)]'}`}>
              <Star className={`h-3.5 w-3.5 ${follows.length ? 'fill-amber-400 text-amber-500' : ''}`} aria-hidden />My teams{follows.length > 0 && <span className="rounded-full bg-amber-200/70 px-1.5 text-[11px]">{follows.length}</span>}
              <ChevronDown className={`h-3.5 w-3.5 transition ${teamsOpen ? 'rotate-180' : ''}`} aria-hidden />
            </button>
            {follows.length > 0 && (
              <label className="ink-2 tap-h flex cursor-pointer items-center gap-2 text-xs font-medium">
                <input type="checkbox" checked={onlyMine} onChange={(e) => { setOnlyMine(e.target.checked); track('calendar_only_mine', { on: e.target.checked }); }} className="h-4 w-4 accent-[var(--color-brand-600)]" />
                Only my teams
              </label>
            )}
          </div>
          {teamsOpen && (
            <div id="cal-teams" className="surface shadow-lift absolute left-0 z-30 mt-2 w-full max-w-md rounded-2xl p-3">
              {follows.length > 0 && (
                <div className="mb-3 flex flex-wrap gap-1.5">
                  {follows.map((f) => (
                    <button key={f.key} type="button" onClick={() => toggleFollow(f)} aria-label={`Unfollow ${f.label}`}
                            className="tap-h inline-flex items-center gap-1 rounded-full bg-amber-100 px-3 py-1 text-xs font-semibold text-amber-900 hover:bg-amber-200">{f.label}<X className="h-3 w-3" aria-hidden /></button>
                  ))}
                </div>
              )}
              <input value={teamQ} onChange={(e) => setTeamQ(e.target.value)} placeholder="Find a team (soccer, girls basketball…)" aria-label="Find a team" type="search"
                     className="surface-2 tap-h w-full rounded-full px-4 py-2 text-base outline-none focus:ring-4 focus:ring-brand-500/10 sm:text-sm" />
              <div className="mt-2 flex max-h-52 flex-wrap gap-1.5 overflow-y-auto pr-1">
                {teamHits.length === 0 && <p className="ink-2 px-1 py-2 text-xs">{teams.length === 0 ? 'Teams show up once the month has loaded.' : 'No team matches.'}</p>}
                {teamHits.map((t) => { const on = followKeys.has(canon(t.key)); return (
                  <button key={t.key} type="button" onClick={() => toggleTeam(t)} aria-pressed={on}
                          className={`tap-h rounded-full px-3 py-1 text-xs font-semibold transition ${on ? 'bg-amber-100 text-amber-900' : 'surface-2 hover:bg-brand-500/10'}`}>{on ? '★ ' : ''}{t.label}</button>
                ); })}
              </div>
              <div className="mt-2 flex justify-end"><button type="button" onClick={() => setTeamsOpen(false)} className="tap-h rounded-full px-3 text-xs font-semibold text-brand-700 hover:bg-brand-100">Done</button></div>
            </div>
          )}
        </div>

        {state === 'error' && (
          <div role="alert" className="surface rounded-2xl p-8 text-center">
            <CalendarX2 className="ink-2 mx-auto mb-3 h-8 w-8" />
            <p className="font-semibold">The calendar couldn’t load</p>
            <p className="ink-2 mt-1 text-sm">The server may be waking up. Give it a few seconds.</p>
            <button onClick={load} className="tap-box mt-4 rounded-full bg-brand-900 px-4 py-2 text-sm font-semibold text-white hover:bg-brand-700">Try again</button>
          </div>
        )}

        {state !== 'error' && view === 'month' && (
          <div className="grid gap-5 lg:grid-cols-[1fr_21rem]">
            <div className="surface shadow-soft overflow-hidden rounded-3xl">
              <div aria-hidden className="grid grid-cols-7 border-b hairline bg-brand-50 text-center text-xs font-semibold uppercase tracking-wider text-brand-600">
                {['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((d) => <div key={d} className="py-2.5">{d}</div>)}
              </div>
              <div role="group" aria-label={`${monthLabel}, ${filtered.length} events`} aria-busy={state === 'loading'} className={`grid grid-cols-7 transition-opacity ${state === 'loading' ? 'opacity-50' : ''}`}>
                {grid.map((d) => {
                  const k = iso(d), list = byDay.get(k) ?? [], mine = followKeys.size > 0 && list.some((e) => isMine(e, followKeys)), inMonth = d.getMonth() === cursor.getMonth(), isToday = k === todayIso, isSel = k === selected;
                  const badge = showDays ? dayBadge(days[k]) : null, off = noClasses(k);
                  const dayWord = off ? 'no classes' : badge && badge.tone !== 'off' ? (badge.tone === 'class' || badge.tone === 'special' ? `${badge.text} day` : badge.text.toLowerCase()) : '';
                  return (
                    <button key={k} onClick={() => pick(k, list.length)} aria-pressed={isSel} aria-current={isToday ? 'date' : undefined}
                            aria-label={`${d.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' })}${isToday ? ', today' : ''}${dayWord ? `, ${dayWord}` : ''}, ${list.length ? `${list.length} event${list.length === 1 ? '' : 's'}` : 'no events'}${mine ? ', one of your teams plays' : ''}`}
                            className={`relative min-h-[4.75rem] min-w-0 border-b border-r hairline p-1.5 text-left transition hover:bg-[var(--surface-2)] focus-visible:z-10 md:min-h-[7.5rem] md:p-2 ${!inMonth ? 'opacity-70' : ''} ${off && !isSel ? 'bg-amber-500/10' : d.getDay() % 6 === 0 && !isSel ? 'bg-brand-50/70' : ''} ${isSel ? 'bg-brand-500/10 ring-2 ring-inset ring-brand-500' : ''}`}>
                      <span aria-hidden className={`grid h-6 w-6 place-items-center rounded-full text-xs font-semibold md:h-7 md:w-7 md:text-sm ${isToday ? 'bg-brand-600 text-white shadow-soft' : ''}`}>{d.getDate()}</span>
                      {badge && badge.tone !== 'off' && (
                        <span aria-hidden title={dayHeadline(days[k])} className={`absolute right-1.5 top-1.5 rounded px-1 text-[10px] font-bold leading-4 ${badge.tone === 'special' ? 'bg-violet-500/15 text-violet-800' : badge.tone === 'event' ? 'bg-sky-500/15 text-sky-800' : 'bg-brand-500/10 text-brand-700'}`}><span className="md:hidden">{badge.short}</span><span className="hidden md:inline">{badge.text}</span></span>
                      )}
                      {off && <span aria-hidden className="absolute right-1.5 top-1.5 rounded bg-amber-500/20 px-1 text-[10px] font-bold leading-4 text-amber-900">Off</span>}
                      {mine && <Star aria-hidden className={`absolute ${badge || off ? 'right-1.5 top-6' : 'right-1.5 top-1.5'} h-3 w-3 fill-amber-400 text-amber-500`} />}
                      <div aria-hidden className="mt-1 hidden space-y-0.5 md:block">
                        {list.slice(0, 3).map((e, i) => (
                          <div key={i} className={`truncate rounded px-1.5 py-0.5 text-xs font-medium leading-tight ${catMeta(e.category).chip}`}>{e.summary.trim()}</div>
                        ))}
                        {list.length > 3 && <div className="ink-2 px-1 text-xs font-medium">+{list.length - 3} more</div>}
                      </div>
                      <div aria-hidden className="mt-1 flex flex-wrap gap-0.5 md:hidden">
                        {list.slice(0, 4).map((e, i) => <span key={i} className={`h-2 w-2 rounded-full ${catMeta(e.category).dot}`} />)}
                      </div>
                    </button>
                  );
                })}
              </div>
              {showDays && Object.keys(days).length > 0 && (
                <p className="ink-2 border-t hairline px-3 py-2 text-[11px] leading-snug">
                  <b>A, A′, B, B′</b>: Upper School class-day type from the master schedule. <span className="rounded bg-violet-500/15 px-1 font-bold text-violet-800">Purple</span> = Community-time bell schedule. <b>Off</b> = no classes.
                </p>
              )}
            </div>

            <aside ref={detailRef} aria-label="Selected day" className="surface shadow-soft h-fit scroll-mt-4 rounded-3xl border-t-4 border-t-brand-500 p-4 lg:sticky lg:top-4">
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs font-semibold uppercase tracking-wider text-brand-600">{selected === todayIso ? 'Today' : 'Selected day'}</p>
                <button type="button" onClick={() => topRef.current?.scrollIntoView({ behavior: typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' })}
                        className="tap-h -mr-2 inline-flex items-center gap-1 rounded-full px-3 text-xs font-semibold text-brand-700 hover:bg-brand-100 lg:hidden"><ArrowUp className="h-3.5 w-3.5" aria-hidden />Back to month</button>
              </div>
              <h3 className="wrap-any mb-1 text-xl font-bold">{parseISO(selected).toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' })}</h3>
              {(() => {
                const info = showDays ? days[selected] : undefined, off = noClasses(selected);
                const head = dayHeadline(info) || (off ? 'No classes' : '');
                if (!head && !info?.event) return <div className="mb-2" />;
                return (
                  <div className="mb-3 text-sm">
                    {head && <p className={`font-semibold ${off ? 'text-amber-800' : 'text-brand-700'}`}>{head}</p>}
                    {info?.event && <p className="ink-2 text-xs">{info.label?.split(',')[0]?.trim() ? `${info.label.split(',')[0].trim()}: ` : ''}{info.event}</p>}
                    {info?.schedule && info.schedule !== 'full_day' && (
                      <button type="button" onClick={() => { track('calendar_ask', { summary: 'special schedule' }); onAsk(`What are the bell times on ${parseISO(selected).toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' })}?`); }}
                              className="mt-1 text-xs font-semibold text-brand-700 underline underline-offset-2">See the bell times for this day</button>
                    )}
                  </div>
                );
              })()}
              {dayEvents.length === 0 ? <Empty practicesHidden={!practices && events.some((e) => onDay(e, selected) && e.kind === 'practice')} /> :
                <div className="space-y-2.5">{dayEvents.map((e, i) => <EventCard key={`${e.event_date}-${e.start_time}-${e.summary}-${i}`} e={e} onAsk={onAsk} followKeys={followKeys} />)}</div>}
              {nextGames.length > 0 && (
                <div className="mt-4 border-t hairline pt-3">
                  <p className="mb-1.5 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-amber-700"><Star className="h-3 w-3 fill-amber-400 text-amber-500" aria-hidden />Next for your teams</p>
                  <ul aria-label="Next games for your teams" className="space-y-1">
                    {nextGames.map((e, i) => (
                      <li key={i}>
                        <button type="button" onClick={() => { const d = parseISO(e.event_date); setCursor(new Date(d.getFullYear(), d.getMonth(), 1)); setSelected(e.event_date); track('calendar_next_game', { team: e.summary.slice(0, 40) }); }}
                                className="w-full rounded-xl px-2 py-1.5 text-left hover:bg-brand-500/10">
                          <span className="block text-[11px] font-semibold text-brand-600">{parseISO(e.event_date).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' })}{e.start_time ? ` · ${timeLabel(e)}` : ''}{e.home_away ? ` · ${e.home_away === 'home' ? 'Home' : 'Away'}` : ''}</span>
                          <span className="wrap-any block text-[13px] font-semibold leading-snug">{e.summary.trim()}</span>
                        </button>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </aside>
          </div>
        )}

        {state !== 'error' && view === 'agenda' && (
          <div className="space-y-6">
            {state === 'loading' && agendaDays.length === 0 && <div className="surface rounded-2xl p-6" aria-busy><div className="space-y-2.5"><div className="shimmer h-3 w-2/3 rounded-full" /><div className="shimmer h-3 w-1/2 rounded-full" /><div className="shimmer h-3 w-3/5 rounded-full" /></div></div>}
            {state === 'ok' && agendaDays.length === 0 && <div className="surface rounded-2xl p-8"><Empty filtered={cats.size > 0 || !!q.trim()} /></div>}
            {agendaDays.map(([k, list]) => (
              <section key={k}>
                <h3 className="mb-2 flex items-baseline gap-2 text-sm font-semibold">
                  <span className={k === todayIso ? 'text-brand-700' : ''}>{parseISO(k).toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' })}</span>
                  {k === todayIso && <span className="rounded-full bg-brand-700 px-2 py-0.5 text-[10px] text-white">Today</span>}
                  {(showDays && dayHeadline(days[k])) || noClasses(k) ? <span className="ink-2 text-xs font-medium">{(showDays && dayHeadline(days[k])) || 'No classes'}</span> : null}
                </h3>
                <div className="grid gap-2.5 md:grid-cols-2">{list.map((e, i) => <EventCard key={i} e={e} onAsk={onAsk} followKeys={followKeys} />)}</div>
              </section>
            ))}
          </div>
        )}
        {state === 'ok' && events.length === 0 && (
          <p className="ink-2 mt-6 text-center text-sm">No events found for this month yet.</p>
        )}
      </div>
    </div>
  );
}

function Empty({ practicesHidden, filtered }: { practicesHidden?: boolean; filtered?: boolean }) {
  return (
    <div className="py-4 text-center">
      <CalendarX2 className="ink-2 mx-auto mb-2 h-6 w-6" />
      <p className="text-sm font-medium">Nothing scheduled</p>
      {filtered && <p className="ink-2 mt-1 text-xs">Nothing matches the current filters or search.</p>}
      {practicesHidden && <p className="ink-2 mt-1 text-xs">Practices are hidden — turn on “Show practices”.</p>}
    </div>
  );
}

const isMine = (e: CalEvent, keys: Set<string>) => e.category === 'athletics' && keys.has(canon(parseTeam(e.summary)?.key ?? ''));

function EventCard({ e, onAsk, followKeys }: { e: CalEvent; onAsk: (q: string) => void; followKeys: Set<string> }) {
  const cat = catMeta(e.category);
  const team = e.category === 'athletics' ? parseTeam(e.summary) : null;
  const following = !!team && followKeys.has(canon(team.key));
  const [more, setMore] = useState(false);
  const long = (e.description?.length ?? 0) > 150;
  return (
    <div className={`surface rounded-2xl border-l-4 p-3.5 ${cat.edge} ${following ? 'ring-1 ring-amber-300' : ''}`}>
      <div className="flex items-start gap-2.5">
        <span className={`mt-1.5 h-2.5 w-2.5 shrink-0 rounded-full ${cat.dot}`} />
        <div className="min-w-0 flex-1">
          <p className="wrap-any text-sm font-semibold leading-snug">{e.summary.trim()}</p>
          <div className="ink-2 mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
            <span className="inline-flex items-center gap-1"><Clock className="h-3 w-3 shrink-0" aria-hidden />{e.end_date > e.event_date ? e.when : timeLabel(e)}</span>
            {e.location && <span className="wrap-any inline-flex min-w-0 items-center gap-1"><MapPin className="h-3 w-3 shrink-0" aria-hidden />{e.location}</span>}
          </div>
          <div className="mt-2 flex flex-wrap items-center gap-1.5">
            <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${cat.chip}`}>{cat.label}</span>
            {e.kind === 'game' && <span className="rounded-full bg-brand-800/10 px-2 py-0.5 text-[11px] font-semibold text-brand-800">Game</span>}
            {e.home_away === 'home' && <span className="inline-flex items-center gap-1 rounded-full bg-brand-100 px-2 py-0.5 text-[11px] font-semibold text-brand-700"><Home className="h-2.5 w-2.5" />Home</span>}
            {e.home_away === 'away' && <span className="inline-flex items-center gap-1 rounded-full bg-slate-500/10 px-2 py-0.5 text-[11px] font-semibold"><Plane className="h-2.5 w-2.5" />Away</span>}
          </div>
          {e.description && (
            <div className="mt-2">
              <p className={`ink-2 wrap-any whitespace-pre-line text-[13px] leading-relaxed ${!more && long ? 'line-clamp-3' : ''}`}>{e.description}</p>
              {long && <button type="button" onClick={() => setMore((m) => !m)} aria-expanded={more} className="tap-h text-xs font-semibold text-brand-600 hover:underline">{more ? 'Show less' : 'Show more'}</button>}
            </div>
          )}
          <div className="mt-2.5 flex flex-wrap gap-1.5">
            <button onClick={() => { downloadIcs(e); track('calendar_add', { summary: e.summary.slice(0, 60) }); }} className="surface-2 tap-box gap-1 rounded-full px-3 py-1 text-xs font-semibold hover:bg-brand-500/10"><CalendarPlus className="h-3 w-3" />Add to calendar</button>
            <button onClick={() => { track('calendar_ask', { summary: e.summary.slice(0, 60) }); onAsk(`Tell me about "${e.summary.trim()}" on ${e.when}`); }} className="surface-2 tap-box gap-1 rounded-full px-3 py-1 text-xs font-semibold hover:bg-brand-500/10"><MessageCircle className="h-3 w-3" />Ask Nueva AI</button>
            {team && (
              <button onClick={() => toggleFollow(getFollows().find((f) => canon(f.key) === canon(team.key)) ?? team)} aria-pressed={following} aria-label={following ? `Following ${team.label}. Tap to unfollow` : `Follow ${team.label}`}
                      className={`tap-box gap-1 rounded-full px-3 py-1 text-xs font-semibold ${following ? 'bg-amber-100 text-amber-900 hover:bg-amber-200' : 'surface-2 hover:bg-brand-500/10'}`}>
                <Star className={`h-3 w-3 ${following ? 'fill-amber-500 text-amber-600' : ''}`} />{following ? 'Following' : 'Follow team'}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
