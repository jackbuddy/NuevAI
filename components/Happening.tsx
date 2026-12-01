'use client';

import { useEffect, useMemo, useState } from 'react';
import { CalendarX2, Sparkles, Star, Trophy, UtensilsCrossed } from 'lucide-react';
import { CalEvent, appliesToCampus, cancelsClasses, iso, nowLA, parseISO, teamCanon, timeLabel } from '@/lib/calendar';
import { CAMPUSES, Campus } from '@/lib/chat';
import { track } from '@/lib/analytics';
import { Followed, getFollows, onFollowsChange } from '@/lib/visit';
import { parseTeam } from '@/lib/ux-logic';

interface Lunch { items?: string[]; available?: boolean; month_available?: boolean; month_label?: string; closed_reason?: string | null }

const addDays = (d: string, n: number) => { const x = parseISO(d); x.setDate(x.getDate() + n); return iso(x); };
const dayLabel = (d: string, today: string) =>
  d === today ? 'Today' : d === addDays(today, 1) ? 'Tomorrow' : parseISO(d).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
// weekends show the next school day's menu instead of an empty card
const lunchDay = (today: string) => { const w = parseISO(today).getDay(); return w === 6 ? addDays(today, 2) : w === 0 ? addDays(today, 1) : today; };
// "Asian Inspired: Orange Chicken, Steamed Rice and Veggies" -> "Orange Chicken"; the vegetarian twin of a dish is dropped
const dishNames = (items: string[]) => {
  const out: string[] = [];
  for (const it of items) {
    if (/^(plant inspired|earthly selections)/i.test(it)) continue;
    const name = (it.includes(':') ? it.slice(it.indexOf(':') + 1) : it).split(/,| and /)[0].trim();
    if (name && !out.includes(name)) out.push(name);
  }
  return out;
};
// San Mateo is the Upper School ("US ..." teams); Hillsborough is the Lower/Middle School. Prefer the viewer's campus when it has anything.
const forCampusOf = (campus: Campus | null) => (list: CalEvent[]) => {
  if (!campus) return list;
  const mine = list.filter((e) => (campus === 'san_mateo') === /^US\b/.test(e.summary.trim()));
  return mine.length ? mine : list;
};
const byTime = (a: CalEvent, b: CalEvent) => a.event_date.localeCompare(b.event_date) || (a.start_time ?? '').localeCompare(b.start_time ?? '');

/** What is going on that people might not already know about: the next games, programming and today's lunch. */
export function Happening({ campus, onCampus, onOpenCalendar, onAsk }: {
  campus: Campus | null; onCampus: (c: Campus) => void; onOpenCalendar: () => void; onAsk: (q: string) => void;
}) {
  const [today] = useState(() => nowLA().date);
  const [events, setEvents] = useState<CalEvent[] | null>(null);
  const [lunch, setLunch] = useState<Lunch | null | undefined>(undefined);   // undefined: loading, null: unavailable
  const [follows, setFollows] = useState<Followed[]>([]);   // read after mount: localStorage is not available during the server render
  useEffect(() => { setFollows(getFollows()); return onFollowsChange(() => setFollows([...getFollows()])); }, []);

  useEffect(() => {
    const ac = new AbortController();
    fetch(`/api/calendar?from=${today}&to=${addDays(today, 14)}&limit=400`, { signal: ac.signal }).then((r) => (r.ok ? r.json() : null)).then((j) => setEvents(j?.events ?? [])).catch(() => {});
    return () => ac.abort();
  }, [today]);

  useEffect(() => {
    if (!campus) { setLunch(undefined); return; }
    const ac = new AbortController();
    setLunch(undefined);
    fetch(`/api/lunch?campus=${campus}&date=${lunchDay(today)}`, { signal: ac.signal }).then((r) => (r.ok ? r.json() : null)).then((j) => setLunch(j && !j.error ? j : null)).catch(() => {});
    return () => ac.abort();
  }, [campus, today]);

  const { noSchool, games, programs, mine } = useMemo(() => {
    const forCampus = forCampusOf(campus);
    const all = events ?? [];
    // followed teams: the next game (or match-day event) of each, soonest first, from the two-week window
    const mine = follows.filter((f, i) => follows.findIndex((g) => teamCanon(g.key) === teamCanon(f.key)) === i).map((f) => {      // one card per team even if it was followed under two spellings
      const ofTeam = all.filter((e) => e.category === 'athletics' && e.kind !== 'practice' && e.end_date >= today && teamCanon(parseTeam(e.summary)?.key ?? '') === teamCanon(f.key)).sort(byTime);
      const next = ofTeam.find((e) => e.kind === 'game') ?? ofTeam[0] ?? null;   // a real game beats a "first day of scrimmages" notice
      return { team: f, next };
    }).sort((a, b) => (a.next?.event_date ?? '9').localeCompare(b.next?.event_date ?? '9') || (a.next?.start_time ?? '').localeCompare(b.next?.start_time ?? ''));
    const ev = all.filter((e) => e.event_date <= addDays(today, 7));
    const upcoming = (list: CalEvent[]) => {
      const sorted = [...list].sort(byTime);
      const first = sorted[0]?.event_date;   // today's items if there are any, otherwise the next day that has some
      return first ? sorted.filter((e) => e.event_date === first).slice(0, 2) : [];
    };
    return {
      // a no-classes event counts only for the viewer's own division ("No LS/MS Classes" is a normal school day in San Mateo)
      noSchool: ev.find((e) => e.category === 'no_school' && e.event_date <= today && e.end_date >= today && (e.no_classes ? cancelsClasses(e, campus) : appliesToCampus(e, campus))) ?? null,
      games: upcoming(forCampus(ev.filter((e) => e.kind === 'game'))),
      programs: upcoming(ev.filter((e) => e.kind === 'event' && e.category !== 'athletics' && e.category !== 'no_school' && appliesToCampus(e, campus))),
      mine,
    };
  }, [events, today, follows, campus]);

  const campusName = CAMPUSES.find((c) => c.id === campus)?.label;
  const card = 'surface shadow-soft group flex min-w-[15.5rem] flex-1 snap-start flex-col gap-2 rounded-2xl p-3.5 text-left transition hover:-translate-y-0.5 hover:shadow-lift sm:min-w-0';
  const chip = (cls: string) => `grid h-8 w-8 shrink-0 place-items-center rounded-full ${cls}`;
  const label = 'text-[11px] font-bold uppercase tracking-wider';

  const lunchBody = (() => {
    if (!campus) {
      return (
        <div className="space-y-2">
          <p className="ink-2 text-xs">Which campus?</p>
          <div className="flex flex-wrap gap-1.5">
            {CAMPUSES.map((c) => (
              <button key={c.id} type="button" onClick={() => { track('happening_campus', { campus: c.id }); onCampus(c.id); }}
                      className="tap-h rounded-full bg-amber-100 px-3 py-1.5 text-xs font-semibold text-amber-900 transition hover:bg-amber-200">{c.label}</button>
            ))}
          </div>
        </div>
      );
    }
    if (lunch === undefined) return <div className="space-y-1.5" aria-busy><div className="shimmer h-3 w-3/4 rounded-full" /><div className="shimmer h-3 w-1/2 rounded-full" /></div>;
    if (lunch === null) return <p className="ink-2 text-xs">Menu unavailable right now.</p>;
    if (lunch.available && lunch.items?.length) {
      const names = dishNames(lunch.items);
      return <p className="wrap-any text-sm font-semibold leading-snug">{(names.length ? names : lunch.items).slice(0, 4).join(' · ')}</p>;
    }
    return <p className="ink-2 text-xs">{lunch.closed_reason || (lunch.month_available === false ? `The ${lunch.month_label ?? 'new'} menu isn’t posted yet.` : 'No menu listed for today.')}</p>;
  })();

  const cards: React.ReactNode[] = [];

  if (noSchool) {
    cards.push(
      <button key="noschool" type="button" onClick={() => { track('happening_click', { card: 'no_school' }); onOpenCalendar(); }} className={card}>
        <span className="flex items-center gap-2"><span className={chip('bg-rose-100 text-rose-700')}><CalendarX2 className="h-4 w-4" aria-hidden /></span><span className={`${label} text-rose-700`}>No school today</span></span>
        <span className="wrap-any text-sm font-semibold leading-snug">{noSchool.summary.trim()}</span>
      </button>,
    );
  }

  if (mine.length && events) {
    cards.push(
      <button key="mine" type="button" onClick={() => { track('happening_click', { card: 'your_teams' }); onOpenCalendar(); }} className={card}>
        <span className="flex items-center gap-2"><span className={chip('bg-brand-100 text-brand-700')}><Star className="h-4 w-4" aria-hidden /></span><span className={`${label} text-brand-700`}>Your teams</span></span>
        <span className="space-y-1.5">
          {mine.slice(0, 3).map(({ team, next }) => (
            <span key={team.key} className="block">
              <span className="wrap-any block text-sm font-semibold leading-snug">{team.label}</span>
              <span className="ink-2 block text-xs">{next
                ? `${dayLabel(next.event_date, today)} · ${timeLabel(next)}${next.home_away === 'home' ? ' · Home' : next.home_away === 'away' ? ' · Away' : ''}${parseTeam(next.summary)?.opponent ? ` · ${parseTeam(next.summary)!.opponent}` : ''}`
                : 'No games in the next two weeks'}</span>
            </span>
          ))}
        </span>
      </button>,
    );
  }

  if (games.length) {
    cards.push(
      <button key="games" type="button" onClick={() => { track('happening_click', { card: 'games' }); onOpenCalendar(); }} className={card}>
        <span className="flex items-center gap-2"><span className={chip('bg-teal-100 text-teal-700')}><Trophy className="h-4 w-4" aria-hidden /></span><span className={`${label} text-teal-700`}>Games · {dayLabel(games[0].event_date, today)}</span></span>
        <span className="space-y-1">
          {games.map((e, i) => (
            <span key={i} className="block"><span className="wrap-any block text-sm font-semibold leading-snug">{e.summary.trim()}</span>
              <span className="ink-2 block text-xs">{timeLabel(e)}{e.home_away === 'home' ? ' · Home' : e.home_away === 'away' ? ' · Away' : ''}</span></span>
          ))}
        </span>
      </button>,
    );
  }

  cards.push(
    <div key="lunch" className={`${card} cursor-default hover:translate-y-0 hover:shadow-soft`}>
      <button type="button" onClick={() => { track('happening_click', { card: 'lunch' }); onAsk("What’s for lunch today?"); }} className="tap-h flex items-center gap-2 text-left">
        <span className={chip('bg-amber-100 text-amber-800')}><UtensilsCrossed className="h-4 w-4" aria-hidden /></span>
        <span className={`${label} text-amber-800`}>Lunch{campusName ? ` · ${campusName}` : ''}{lunchDay(today) !== today ? ` · ${dayLabel(lunchDay(today), today)}` : ''}</span>
      </button>
      {lunchBody}
    </div>,
  );

  if (programs.length) {
    cards.push(
      <button key="programs" type="button" onClick={() => { track('happening_click', { card: 'programs' }); onOpenCalendar(); }} className={card}>
        <span className="flex items-center gap-2"><span className={chip('bg-violet-100 text-violet-700')}><Sparkles className="h-4 w-4" aria-hidden /></span><span className={`${label} text-violet-700`}>On campus · {dayLabel(programs[0].event_date, today)}</span></span>
        <span className="space-y-1">
          {programs.map((e, i) => (
            <span key={i} className="block"><span className="wrap-any block text-sm font-semibold leading-snug">{e.summary.trim()}</span>
              <span className="ink-2 block text-xs">{timeLabel(e)}{e.location ? ` · ${e.location}` : ''}</span></span>
          ))}
        </span>
      </button>,
    );
  }

  return (
    <section aria-label="Happening" className="animate-rise mt-9" style={{ animationDelay: '200ms' }}>
      <h2 className="mb-2.5 px-1 text-center text-[11px] font-bold uppercase tracking-[0.14em] text-brand-500">Happening</h2>
      <div className="no-scrollbar -mx-4 flex snap-x gap-3 overflow-x-auto px-4 pb-1 sm:mx-0 sm:grid sm:grid-cols-[repeat(auto-fit,minmax(0,1fr))] sm:overflow-visible sm:px-0">{cards}</div>
    </section>
  );
}
