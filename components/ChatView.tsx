'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowDown, ArrowUp, CalendarDays, Check, ChevronDown, Copy, GraduationCap, History, Lightbulb, Link2, MapPin, RotateCw, Info, ShieldCheck, Square, SquarePen, Trophy, UtensilsCrossed, Users, Zap } from 'lucide-react';
import { Markdown } from './Markdown';
import { Logo } from './Logo';
import { track } from '@/lib/analytics';
import { AnswerFeedback, type FbPatch } from './AnswerFeedback';
import { fallbackProps, fallbackWhy } from '@/lib/feedback-logic';
import { clearLastAnswer, noteLastAnswer } from '@/lib/lastanswer';
import { Message, Role, Campus, loadCampus, loadRole, saveCampus, saveGrade, saveRole, streamChat, uid } from '@/lib/chat';
import { nowLA } from '@/lib/calendar';
import { Preferences } from './Preferences';
import { Happening } from './Happening';
import { IdeasSheet } from './IdeasSheet';
import { Hint } from './Hint';
import { InstallPrompt } from './InstallPrompt';
import { WhatsNew } from './WhatsNew';
import { PLACEHOLDERS } from '@/lib/ideas';
import { comingUpStarter, teacherStarter } from '@/lib/starters';
import { HintId, Starter, Topic, chooseHint, provenance, rankStarters, topicOf } from '@/lib/ux-logic';
import { Visit, addRecent, endOnboarding, hintResolved, hintShown, markUsed, noteAnswer, onUxChange, onboardingShown, readVisit, recents, ux } from '@/lib/visit';

// short, concrete things people actually ask. The first four lead with answers that are quick and reliable (lunch, games,
// school days, clubs); the extras only matter once someone has already asked the first ones. Policy/course questions live in Ideas.
type StarterItem = Starter & { icon: typeof Trophy };
const STARTERS: StarterItem[] = [
  { icon: UtensilsCrossed, label: 'What’s for lunch today?', topic: 'lunch' },
  { icon: Trophy, label: 'When is the next home game?', topic: 'games' },
  { icon: GraduationCap, label: 'Who teaches Biology?', topic: 'courses' },     // replaced by a rotating, date-aware pick (lib/starters.ts)
  { icon: CalendarDays, label: 'When is the next no-school day?', topic: 'calendar' },   // likewise
  { icon: Users, label: 'Which clubs meet today?', topic: 'clubs' },
  { icon: Trophy, label: 'What games are this week?', topic: 'games' },
];
const STARTERS_BY_ROLE: Record<Role, StarterItem[]> = {
  student: STARTERS,
  parent: [
    { icon: UtensilsCrossed, label: 'What’s for lunch today?', topic: 'lunch' },
    { icon: Trophy, label: 'When is the next home game?', topic: 'games' },
    { icon: MapPin, label: 'How do I book a campus tour?', topic: 'resources' },
    { icon: CalendarDays, label: 'When is the next no-school day?', topic: 'calendar' },
    { icon: GraduationCap, label: 'Who teaches Biology?', topic: 'courses' },
    { icon: Trophy, label: 'What games are this week?', topic: 'games' },
  ],
  staff: [
    { icon: UtensilsCrossed, label: 'What’s for lunch today?', topic: 'lunch' },
    { icon: CalendarDays, label: 'When are the next PD days?', topic: 'calendar' },
    { icon: Trophy, label: 'When is the next home game?', topic: 'games' },
    { icon: CalendarDays, label: 'What kind of day is it tomorrow?', topic: 'school_day' },
    { icon: Users, label: 'Which clubs meet today?', topic: 'clubs' },
    { icon: Trophy, label: 'What games are this week?', topic: 'games' },
  ],
};
/** Swap the two date-aware slots (a real teacher/course question, the next break) into a role's list. */
function withDated(pool: StarterItem[], todayIso: string): StarterItem[] {
  const teach = teacherStarter(todayIso), soon = comingUpStarter(todayIso);
  return pool.map((s) => (s.topic === 'courses' ? { ...s, ...teach } : s.label === 'When is the next no-school day?' && s.topic === 'calendar' ? { ...s, ...soon } : s));
}
const STARTER_TONE: Partial<Record<Topic, { chip: string; pill: string }>> & { other: { chip: string; pill: string } } = {
  lunch: { chip: 'bg-amber-100 text-amber-800', pill: 'border-amber-200/70 bg-amber-50/70 hover:bg-amber-50' },
  games: { chip: 'bg-teal-100 text-teal-700', pill: 'border-teal-200/70 bg-teal-50/70 hover:bg-teal-50' },
  courses: { chip: 'bg-violet-100 text-violet-700', pill: 'border-violet-200/70 bg-violet-50/70 hover:bg-violet-50' },
  calendar: { chip: 'bg-sky-100 text-sky-700', pill: 'border-sky-200/70 bg-sky-50/70 hover:bg-sky-50' },
  school_day: { chip: 'bg-sky-100 text-sky-700', pill: 'border-sky-200/70 bg-sky-50/70 hover:bg-sky-50' },
  clubs: { chip: 'bg-rose-100 text-rose-700', pill: 'border-rose-200/70 bg-rose-50/70 hover:bg-rose-50' },
  resources: { chip: 'bg-brand-100 text-brand-700', pill: 'border-brand-200/70 bg-brand-50/70 hover:bg-brand-50' },
  other: { chip: 'bg-brand-100 text-brand-700', pill: 'border-brand-200/70 bg-brand-50/70 hover:bg-brand-50' },
};
const LOADING_LABEL: Partial<Record<Topic, string>> = {
  lunch: 'Checking the lunch menu…', courses: 'Checking the course sheet…', games: 'Looking at the athletics calendar…', school_day: 'Checking the school calendar…',
  calendar: 'Checking the school calendar…', clubs: 'Looking through the clubs list…', resources: 'Looking for the right link…',
};
const STORE_KEY = 'nuevai.chat.v2';

export function ChatView({ pendingAsk, onAskConsumed, onOpenCalendar, onOpenResources }: { pendingAsk: string | null; onAskConsumed: () => void; onOpenCalendar: () => void; onOpenResources: () => void }) {
  const [messages, setMessages] = useState<Message[]>([]);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [waking, setWaking] = useState(false);
  const [greeting, setGreeting] = useState('Hello');
  const endRef = useRef<HTMLDivElement>(null);
  const taRef = useRef<HTMLTextAreaElement>(null);
  const abortRef = useRef<AbortController | null>(null);
  const msgsRef = useRef<Message[]>([]);
  msgsRef.current = messages;
  const scrollRef = useRef<HTMLDivElement>(null);
  const stick = useRef(true);                       // follow the answer only while the reader is at the bottom
  const lastTop = useRef(0);
  const [away, setAway] = useState(false);          // reader scrolled up: offer a jump back
  const [announce, setAnnounce] = useState('');     // screen-reader status, not the streaming text itself
  const composing = useRef(false);
  const [role, setRole] = useState<Role | null>(null);
  const [campus, setCampus] = useState<Campus | null>(null);
  const campusRef = useRef<Campus | null>(null);
  campusRef.current = campus;
  const [hydrated, setHydrated] = useState(false);   // do not save until the saved chat has been read back
  const [vis, setVis] = useState<Visit | null>(null);  // first visit / returning, read after hydration
  const [hint, setHint] = useState<{ msgId: string; id: HintId } | null>(null);
  const [ideasOpen, setIdeasOpen] = useState(false);
  const [phIdx, setPhIdx] = useState(0);
  const [focused, setFocused] = useState(false);

  // restore conversation for this browser tab
  useEffect(() => {
    try {
      const raw = sessionStorage.getItem(STORE_KEY);
      // an answer that was still empty when the page was refreshed would show a loading skeleton forever: drop it
      if (raw) setMessages((JSON.parse(raw) as Message[]).filter((m) => m.role === 'user' || m.content).map((m) => ({ ...m, streaming: false })));
    } catch {}
    saveGrade(null);   // the grade selector is gone: drop any value saved by an earlier version
    setRole(loadRole());
    setCampus(loadCampus());
    setVis(readVisit());
    setHydrated(true);
    const { date: d, hour: h } = nowLA();
    setGreeting(h < 5 ? 'Up late' : h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening');
  }, []);
  useEffect(() => onUxChange(() => setVis(readVisit())), []);
  useEffect(() => { if (!hydrated) return; try { sessionStorage.setItem(STORE_KEY, JSON.stringify(messages.slice(-24))); } catch {} }, [messages, hydrated]);
  const toBottom = useCallback((smooth = false) => {
    const el = scrollRef.current;
    if (!el) return;
    const reduce = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
    el.scrollTo({ top: el.scrollHeight, behavior: smooth && !reduce ? 'smooth' : 'auto' });
  }, []);
  // Where to follow a growing answer to: the bottom, but never past the point where the answer's own first line would leave the screen.
  // On a phone a long answer therefore opens at its start (the reader scrolls down), instead of landing on its last line.
  const followTop = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return 0;
    const bottom = Math.max(0, el.scrollHeight - el.clientHeight);
    const last = endRef.current?.previousElementSibling as HTMLElement | null;   // the newest message (the answer being written)
    if (!last) return bottom;
    const top = last.getBoundingClientRect().top - el.getBoundingClientRect().top + el.scrollTop - 12;
    return Math.max(0, Math.min(bottom, top));
  }, []);
  const follow = useCallback(() => { scrollRef.current?.scrollTo({ top: followTop(), behavior: 'auto' }); }, [followTop]);
  const onScroll = () => {
    const el = scrollRef.current;
    if (!el) return;
    const near = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
    // only a scroll UP stops the auto-follow: content that grows under a programmatic scroll (action row, rating panel) must not look like the reader leaving
    const up = el.scrollTop < lastTop.current - 2;
    const past = el.scrollTop > followTop() + 8;      // scrolled below the answer's start: the reader is reading on, so stop pulling them back
    lastTop.current = el.scrollTop;
    if (near) { stick.current = true; setAway(false); }
    else if (up || past) { stick.current = false; setAway(true); }
  };
  useEffect(() => { if (stick.current) follow(); }, [messages, follow]);
  // content can grow after the messages change (action row, rating panel, suggestions): keep following while the reader is at the bottom
  const hasMessages = messages.length > 0;
  useEffect(() => {
    const inner = scrollRef.current?.firstElementChild;
    if (!inner || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => { if (stick.current) follow(); });
    ro.observe(inner);
    return () => ro.disconnect();
  }, [hasMessages, follow]);
  // desktop: ready to type. Touch screens: do not pop the keyboard up over the page on load.
  useEffect(() => { if (typeof matchMedia === 'function' && matchMedia('(pointer: fine)').matches && messages.length === 0) taRef.current?.focus(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const t = taRef.current;
    if (!t) return;
    if (!input) { t.style.height = ''; return; }          // empty: let rows/min-height decide (no stale measurement)
    t.style.height = 'auto';
    t.style.height = Math.min(t.scrollHeight, 160) + 'px';
  }, [input]);

  // remember the answer on screen (so "Report a problem" can say which one) and log fallback-style replies once, with their text
  const logAnswer = (a: Message) => {
    noteLastAnswer({ id: a.id, query: a.query ?? '', answer: a.content });
    const why = fallbackWhy(a);
    if (why) track('answer_fallback', fallbackProps(a, why));
  };

  const send = useCallback(async (text: string, via: 'typed' | 'starter' | 'ask' | 'retry' | 'idea' | 'recent' = 'typed') => {
    const q = text.trim();
    if (!q || busy) return;
    const history = msgsRef.current.filter((m) => !m.error && !m.streaming && m.content).map((m) => ({ role: m.role, content: m.content }));
    const aId = uid();
    setHint(null);
    if (via !== 'retry') { endOnboarding(via); addRecent(q); }
    setMessages((p) => [...p, { id: uid(), role: 'user', content: q }, { id: aId, role: 'assistant', content: '', streaming: true, query: q }]);
    setInput('');
    stick.current = true;
    setAnnounce('Assistant is answering');
    setBusy(true);
    setWaking(false);
    const t0 = performance.now();
    let first = 0;
    let done: { cached: boolean; degraded?: boolean } | null = null;
    track('chat_sent', { via, chars: q.length, turn: history.filter((m) => m.role === 'user').length + 1 });
    const wake = setTimeout(() => setWaking(true), 6500);
    const ac = new AbortController();
    abortRef.current = ac;
    const patch = (fn: (m: Message) => Message) => setMessages((p) => p.map((m) => (m.id === aId ? fn(m) : m)));
    let acc = '';
    let srcs: Message['sources'] = [];
    try {
      for (let attempt = 0; ; attempt++) {
        try {
          await streamChat(q, history, {
            onMeta: (m) => { srcs = m.sources; patch((x) => ({ ...x, sources: m.sources, cached: m.cached })); },
            onNotice: (text) => { patch((x) => ({ ...x, notice: text })); },
            onDelta: (t) => { if (!first) { first = performance.now() - t0; setWaking(false); } acc += t; patch((x) => ({ ...x, content: x.content + t })); },
            onReplace: (t) => { acc = t; patch((x) => ({ ...x, content: t })); },
            onDone: (d) => { done = d; setAnnounce('Answer ready'); logAnswer({ id: aId, role: 'assistant', content: acc, query: q, degraded: !!d.degraded, cached: d.cached, sources: srcs, ms: Math.round(first) }); patch((x) => ({ ...x, streaming: false, cached: d.cached, degraded: !!d.degraded, suggestions: d.suggestions ?? [], ms: Math.round(first), totalMs: Math.round(performance.now() - t0) })); },
          }, ac.signal, null, campusRef.current);
          break;
        } catch (err: any) {
          // the model provider is briefly at its per-minute limit: wait a few seconds and try once more, quietly
          if (attempt === 0 && !first && /lot of questions/i.test(String(err?.message))) {
            track('chat_auto_retry');
            await new Promise((r) => setTimeout(r, 4500));
            continue;
          }
          throw err;
        }
      }
      track('chat_rendered', { first_ms: Math.round(first), total_ms: Math.round(performance.now() - t0) });
      if (first > 0 && done) {
        const topic = topicOf(q);
        const wasFirst = ux().answers === 0;
        noteAnswer(topic);
        if (wasFirst) track('first_answer_seen', { ms: Math.round(first), total_ms: Math.round(performance.now() - t0), route: done.degraded ? 'degraded' : done.cached ? 'cached' : 'llm', topic, via });
        const u = ux();
        const id = chooseHint({ topic, answers: u.answers, hasCampus: !!campusRef.current, campusInQuestion: /hillsborough|san mateo/i.test(q), used: u.used, degraded: !!done.degraded, error: false }, u.hints, Date.now());
        if (id) { hintShown(id); setHint({ msgId: aId, id }); }
      }
    } catch (e: any) {
      if (e?.name === 'AbortError') { setAnnounce('Stopped'); patch((x) => ({ ...x, streaming: false, stopped: true, ...(x.content ? {} : { error: true, content: 'Stopped before an answer arrived.' }) })); }
      else {
        setAnnounce('The assistant could not answer');
        track('chat_error_ui', { message: String(e?.message ?? e).slice(0, 120), after_ms: Math.round(performance.now() - t0) });
        patch((x) => ({ ...x, streaming: false, error: true, content: x.content || (/knowledge base/i.test(String(e?.message)) ? 'The assistant can’t reach the school’s knowledge base right now — this is a server setup issue, not your question. Please try again later.' : /lot of questions|temporarily unavailable/i.test(String(e?.message)) ? String(e.message).replace(' - ', ' — ') : String(e?.message).includes('timed out')
          ? 'The assistant took too long to respond. It may be waking up after being idle — please try again in a moment.'
          : 'I couldn’t reach the assistant just now. Check your connection and try again.') }));
      }
    } finally {
      clearTimeout(wake);
      setBusy(false);
      setWaking(false);
    }
  }, [busy]);

  useEffect(() => { if (pendingAsk) { send(pendingAsk, 'ask'); onAskConsumed(); } }, [pendingAsk, send, onAskConsumed]);

  const retry = (m: Message) => { if (m.query) { setMessages((p) => p.filter((x) => x.id !== m.id).slice(0, -1)); setTimeout(() => send(m.query!, 'retry'), 0); } };
  const clear = () => { abortRef.current?.abort(); setMessages([]); clearLastAnswer(); track('chat_cleared'); };
  const chooseRole = (r: Role | null) => { setRole(r); saveRole(r); track('pref_set', { role: r ?? 'none' }); if (r) endOnboarding('pref'); };
  const chooseCampus = (c: Campus | null) => { setCampus(c); saveCampus(c); track('pref_set', { campus: c ?? 'none' }); if (c) endOnboarding('pref'); };
  const empty = messages.length === 0;
  const firstRun = empty && !!vis?.firstRun && !role && !campus;
  useEffect(() => { if (firstRun) onboardingShown('first_run_v1'); }, [firstRun]);

  const openIdeas = useCallback((from: string) => { markUsed('ideas'); track('ideas_open', { from }); endOnboarding('ideas'); setIdeasOpen(true); }, []);
  const closeIdeas = useCallback(() => setIdeasOpen(false), []);
  const pickIdea = (q: string, category: string) => { track('idea_click', { category, label: q.slice(0, 80) }); setIdeasOpen(false); send(q, 'idea'); };
  const actHint = () => {
    if (!hint) return;
    const id = hint.id;
    hintResolved(id, 'click'); setHint(null);
    if (id === 'games_calendar' || id === 'calendar_tab') onOpenCalendar();
    else if (id === 'resources') onOpenResources();
    else if (id === 'ideas') openIdeas('hint');
  };
  const hintCampus = (c: Campus) => { hintResolved('campus', 'click'); chooseCampus(c); setHint(null); };
  const dismissHint = () => { if (hint) hintResolved(hint.id, 'dismiss'); setHint(null); };

  // a rotating placeholder of real questions teaches what is askable; it stops on focus/typing and never moves for reduced-motion users
  useEffect(() => {
    if (!empty || focused || input || typeof matchMedia !== 'function' || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const t = setInterval(() => setPhIdx((i) => (i + 1) % PLACEHOLDERS.length), 4500);
    return () => clearInterval(t);
  }, [empty, focused, input]);
  // "/" jumps to the composer (desktop habit); ignored while typing elsewhere or when Chat is not the visible tab
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (e.key !== '/' || e.metaKey || e.ctrlKey || e.altKey || ideasOpen) return;
      const t = e.target as HTMLElement | null;
      if (t && (/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) || t.isContentEditable)) return;
      const ta = taRef.current;
      if (!ta || ta.offsetParent === null) return;
      e.preventDefault(); ta.focus();
    };
    document.addEventListener('keydown', k);
    return () => document.removeEventListener('keydown', k);
  }, [ideasOpen]);

  const startersShown = useMemo(() => {
    // the date-aware slots rotate daily and the page is prerendered, so the first (server-matching) render uses the plain list
    const base = STARTERS_BY_ROLE[role ?? 'student'];
    const pool = hydrated ? withDated(base, nowLA().date) : base;
    if (!hydrated || firstRun) return pool.slice(0, 4);
    return rankStarters(pool, ux().topics, recents(), 4);
  }, [role, hydrated, firstRun, empty]);   // eslint-disable-line react-hooks/exhaustive-deps
  const recentShown = useMemo(() => (hydrated && empty ? recents().slice(0, 2) : []), [hydrated, empty]);   // eslint-disable-line react-hooks/exhaustive-deps


  const prefs = (
    <div className="inline-flex items-center">
      <Preferences role={role} campus={campus} onRole={chooseRole} onCampus={chooseCampus} />
      <span aria-hidden className="mx-0.5 h-3.5 w-px bg-[var(--line)]" />
      <button type="button" onClick={() => openIdeas('button')} aria-haspopup="dialog"
              className="tap-h inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-[12px] font-medium text-brand-700 transition hover:bg-brand-100">
        <Lightbulb className="h-3.5 w-3.5" aria-hidden />Ideas
      </button>
    </div>
  );

  const composer = (
    <form onSubmit={(e) => { e.preventDefault(); send(input); }}
          className="surface shadow-lift flex items-end gap-2 rounded-[1.75rem] p-2 pl-4 transition sm:pl-5 focus-within:border-brand-400 focus-within:ring-4 focus-within:ring-brand-500/10">
      <textarea ref={taRef} value={input} rows={1} maxLength={1000} onChange={(e) => setInput(e.target.value)}
                onCompositionStart={() => { composing.current = true; }} onCompositionEnd={() => { composing.current = false; }}
                onKeyDown={(e) => {
                  // Enter sends, Shift+Enter is a new line; Enter that confirms an IME candidate (CJK, accents) must not send
                  if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing && !composing.current && e.keyCode !== 229) { e.preventDefault(); send(input); }
                }}
                enterKeyHint="send" autoComplete="off"
                onFocus={() => setFocused(true)} onBlur={() => setFocused(false)}
                placeholder={empty ? PLACEHOLDERS[phIdx] : 'Ask a follow-up…'} aria-label="Ask Nueva AI"
                className="bare max-h-40 min-h-[2.75rem] min-w-0 flex-1 resize-none bg-transparent py-3 text-base outline-none placeholder:text-[var(--ink-2)] sm:text-[15px]" />
      {messages.length > 0 && (
        <button type="button" onClick={clear} aria-label="New chat" title="New chat" className="ink-2 tap-box h-11 shrink-0 gap-1.5 rounded-full px-3 text-xs font-semibold hover:bg-[var(--surface-2)] max-sm:w-11 max-sm:px-0"><SquarePen className="h-4 w-4" aria-hidden /><span className="hidden sm:inline">New chat</span></button>
      )}
      {busy ? (
        <button type="button" onClick={() => abortRef.current?.abort()} aria-label="Stop answering"
                className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-brand-900 text-white transition hover:bg-brand-700">
          <Square className="h-4 w-4 fill-current" aria-hidden />
        </button>
      ) : (
        <button type="submit" disabled={!input.trim()} aria-label="Send"
                className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-brand-900 text-white transition hover:bg-brand-700 disabled:opacity-40">
          <ArrowUp className="h-5 w-5" aria-hidden />
        </button>
      )}
    </form>
  );

  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      <p className="sr-only-live" role="status" aria-live="polite">{announce}</p>
      {empty ? (
        <div className="scroll-thin hero-glow relative min-h-0 flex-1 overflow-y-auto">
          <div className="relative mx-auto flex min-h-full w-full max-w-3xl flex-col justify-center px-4 pb-16 pt-10 md:px-6">
            <div className="animate-rise">
              <p className="mb-1 flex items-center gap-2 text-lg font-semibold text-brand-600"><Logo size={22} />{greeting}</p>
              <h1 className="text-balance text-4xl font-bold leading-[1.1] tracking-tight text-brand-900 md:text-[3.25rem]">
                What would you like to <span className="bg-gradient-to-r from-brand-600 to-sky-500 bg-clip-text text-transparent">know</span>?
              </h1>
              {firstRun && (
                <p className="mt-3 max-w-xl text-[15px] leading-snug text-brand-700 sm:text-base">Ask in plain English, like a text to a friend who knows the school. Tap one to try it.</p>
              )}
            </div>

            <div className="animate-rise mt-8" style={{ animationDelay: '70ms' }}>{composer}</div>
            <div className="animate-rise relative z-20 mt-3 text-center" style={{ animationDelay: '100ms' }}>{prefs}</div>

            {recentShown.length > 0 && (
              <div className="animate-rise mt-4 text-center" style={{ animationDelay: '120ms' }}>
                <p className="mb-1.5 text-[11px] font-bold uppercase tracking-[0.14em] text-brand-500">Pick up where you left off</p>
                <div className="flex flex-wrap justify-center gap-2">
                  {recentShown.map((q) => (
                    <button key={q} onClick={() => { track('recent_click'); send(q, 'recent'); }}
                            className="surface tap-h inline-flex max-w-full items-center gap-2 rounded-full px-4 py-2 text-[13px] font-medium text-brand-800 transition hover:bg-white hover:shadow-soft">
                      <History className="h-3.5 w-3.5 shrink-0 text-brand-500" aria-hidden /><span className="truncate">{q}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* pill-sized starters; each carries a small tinted icon chip in its topic's colour (same hues as Happening and Calendar) */}
            <div className="animate-rise mt-4 flex flex-wrap justify-center gap-2" style={{ animationDelay: '140ms' }} role="group" aria-label="Try one of these questions">
              {startersShown.map((s) => {
                const tone = STARTER_TONE[s.topic] ?? STARTER_TONE.other;
                return (
                  <button key={s.label} onClick={() => { track('starter_click', firstRun ? { label: s.label, first_run: true } : { label: s.label }); send(s.label, 'starter'); }}
                          className={`tap-h group inline-flex max-w-full items-center gap-2 rounded-full border py-1.5 pl-1.5 pr-4 text-[13px] font-medium text-brand-900 transition hover:-translate-y-0.5 hover:shadow-soft ${tone.pill}`}>
                    <span className={`grid h-7 w-7 shrink-0 place-items-center rounded-full ${tone.chip}`}><s.icon className="h-3.5 w-3.5" aria-hidden /></span>
                    <span className="min-w-0 text-left leading-tight">{s.label}</span>
                  </button>
                );
              })}
            </div>
            {firstRun && <p className="ink-2 mt-3 text-center text-[12px] leading-snug">Answers come from Nueva’s calendar, lunch menus and school documents, and can be wrong. Check the sources.</p>}

            <WhatsNew />
            <Happening campus={campus} onCampus={chooseCampus} onOpenCalendar={onOpenCalendar} onAsk={(q) => send(q, 'starter')} />
            <InstallPrompt idle={empty && !input && !busy && !ideasOpen} />
          </div>
        </div>
      ) : (
        <>
          <div ref={scrollRef} onScroll={onScroll} className="scroll-thin relative min-h-0 flex-1 overflow-y-auto">
            <div role="log" aria-label="Conversation" className="mx-auto w-full max-w-3xl space-y-7 px-4 pb-6 pt-8 md:px-6">
              {messages.map((m, i) => (
                <div key={m.id}>
                  <Bubble m={m} onPatch={(p) => setMessages((all) => all.map((x) => (x.id === m.id ? { ...x, ...p } : x)))} waking={waking && !!m.streaming && !m.content} onRetry={() => retry(m)} onOpenCalendar={onOpenCalendar} onHome={clear} />
                  {i === messages.length - 1 && !busy && !m.error && m.suggestions && m.suggestions.length > 0 && (
                    <div className="mt-3 flex flex-wrap gap-2 pl-[38px]">
                      {/* while the campus hint is offering the same choice, do not show it twice */}
                      {m.suggestions.filter((s) => !(hint?.id === 'campus' && hint.msgId === m.id && /\b(san mateo|hillsborough)\b/i.test(s.label))).map((s) => (
                        <button key={s.label} onClick={() => { track('suggestion_click', { label: s.label }); s.action === 'calendar' ? onOpenCalendar() : s.query && send(s.query, 'starter'); }}
                                className="surface-2 tap-h rounded-full border border-transparent px-3.5 py-1.5 text-[13px] font-medium text-brand-800 transition hover:border-[var(--line)] hover:bg-white hover:shadow-soft">
                          {s.label}
                        </button>
                      ))}
                    </div>
                  )}
                  {/* a reply that hedged or redirected and came with no follow-ups: offer the two ways out that always work */}
                  {i === messages.length - 1 && !busy && !m.error && !m.degraded && !(m.suggestions && m.suggestions.length > 0) && fallbackWhy(m) && (
                    <div className="mt-3 flex flex-wrap gap-2 pl-[38px]">
                      <button onClick={() => { track('suggestion_click', { label: 'Browse Resources', from: 'fallback' }); onOpenResources(); }}
                              className="surface-2 tap-h rounded-full border border-transparent px-3.5 py-1.5 text-[13px] font-medium text-brand-800 transition hover:border-[var(--line)] hover:bg-white hover:shadow-soft">Browse Resources</button>
                      <button onClick={() => { track('suggestion_click', { label: 'What can I ask?', from: 'fallback' }); openIdeas('fallback'); }}
                              className="surface-2 tap-h rounded-full border border-transparent px-3.5 py-1.5 text-[13px] font-medium text-brand-800 transition hover:border-[var(--line)] hover:bg-white hover:shadow-soft">What can I ask?</button>
                    </div>
                  )}
                  {i === messages.length - 1 && !busy && hint && hint.msgId === m.id && <Hint id={hint.id} onAct={actHint} onCampus={hintCampus} onDismiss={dismissHint} />}
                </div>
              ))}
              <div ref={endRef} />
            </div>
          </div>
          <div className="relative border-t hairline bg-white px-4 pb-safe pt-3 md:px-6">
            {away && (
              <button onClick={() => { stick.current = true; toBottom(true); }} aria-label="Jump to latest message"
                      className="surface shadow-lift tap-box absolute -top-14 left-1/2 h-11 w-11 -translate-x-1/2 rounded-full bg-white text-brand-800 hover:bg-[var(--surface-2)]">
                <ArrowDown className="h-4 w-4" aria-hidden />
              </button>
            )}
            <div className="mx-auto w-full max-w-3xl">
              {composer}
              <div className="relative z-20 mt-1 text-center">{prefs}</div>
              <p className="ink-2 mt-2 text-center text-[11px] leading-snug">Nueva AI can make mistakes — check sources for anything important. Anonymous analytics only; no account or personal data.</p>
            </div>
          </div>
        </>
      )}
      <IdeasSheet open={ideasOpen} onClose={closeIdeas} onPick={pickIdea} />
    </div>
  );
}

function Bubble({ m, onPatch, waking, onRetry, onOpenCalendar, onHome }: { m: Message; onPatch: (p: FbPatch) => void; waking: boolean; onRetry: () => void; onOpenCalendar: () => void; onHome: () => void }) {
  const [copied, setCopied] = useState(false);
  const [showSrc, setShowSrc] = useState(false);
  const prov = provenance(m.sources);
  const problem = !m.streaming && m.role === 'assistant' && (!!m.error || (!!m.degraded && !!m.content));
  useEffect(() => { if (problem) track('hint_shown', { id: 'fallback' }); }, [problem]);
  const fallback = (
    <p className="ink-2 mt-2 text-xs leading-snug">
      The calendar and Home still work without the assistant:{' '}
      <button type="button" onClick={() => { track('hint_click', { id: 'fallback', to: 'calendar' }); onOpenCalendar(); }} className="tap-h font-semibold text-brand-600 hover:underline">open the calendar</button>
      {' or '}
      <button type="button" onClick={() => { track('hint_click', { id: 'fallback', to: 'home' }); onHome(); }} className="tap-h font-semibold text-brand-600 hover:underline">go to Home</button>.
    </p>
  );
  if (m.role === 'user') {
    return (
      <div className="animate-rise flex justify-end">
        <div className="wrap-any max-w-[85%] whitespace-pre-wrap rounded-3xl rounded-br-lg bg-brand-900 px-4 py-2.5 text-[15px] leading-relaxed text-white">{m.content}</div>
      </div>
    );
  }
  return (
    <div className="animate-rise flex gap-3">
      <div className="mt-0.5 shrink-0"><Logo size={26} /></div>
      <div className="min-w-0 flex-1">
        {m.notice && !m.error && (
          <p role="status" className="ink-2 mb-2 flex items-start gap-1.5 rounded-xl bg-brand-50 px-3 py-2 text-xs leading-snug"><Info className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />{m.notice}</p>
        )}
        {m.error ? (
          <div className="rounded-2xl border border-brand-200 bg-brand-50 p-4 text-sm">
            <p className="text-brand-800">{m.content}</p>
            <button onClick={onRetry} className="tap-box mt-3 gap-1.5 rounded-full bg-brand-900 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-brand-700"><RotateCw className="h-3.5 w-3.5" />Try again</button>
            {fallback}
          </div>
        ) : !m.content ? (
          <div className="surface rounded-2xl p-4">
            <div className="space-y-2.5">
              <div className="shimmer h-3 w-3/4 rounded-full" /><div className="shimmer h-3 w-1/2 rounded-full" /><div className="shimmer h-3 w-2/3 rounded-full" />
            </div>
            <p className="ink-2 mt-3 text-xs">{waking ? 'Waking up the assistant — the first question after a quiet period can take up to a minute. After this it’s fast.' : (LOADING_LABEL[topicOf(m.query ?? '')] ?? 'Searching school documents…')}</p>
          </div>
        ) : (
          <div className={m.streaming ? 'caret' : ''} aria-busy={!!m.streaming}><Markdown streaming={!!m.streaming}>{m.content}</Markdown></div>
        )}
        {!m.streaming && !m.error && m.content && m.stopped && <p className="ink-2 mt-1 text-xs">Stopped.</p>}
        {!m.streaming && !m.error && m.content && m.degraded && (
          <p role="note" className="ink-2 mt-2 flex items-start gap-1.5 text-xs leading-snug"><Info className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />This is a quick summary from the school’s pages; the assistant couldn’t write a full answer just now. Try again in a minute for a better one.</p>
        )}
        {!m.streaming && !m.error && m.content && m.degraded && fallback}
        {!m.streaming && !m.error && m.content && !m.degraded && prov.length > 0 && (
          <p className="ink-2 mt-2 flex items-start gap-1.5 text-xs leading-snug"><ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-brand-500" aria-hidden />From {prov.join(' and ')}</p>
        )}

        {!m.streaming && !m.error && m.content && (
          <div className="mt-2 flex flex-wrap items-center gap-1.5">
            <IconBtn label={copied ? 'Copied' : 'Copy'} onClick={() => { navigator.clipboard?.writeText(m.content); setCopied(true); track('copy_answer'); setTimeout(() => setCopied(false), 1500); }}>{copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}</IconBtn>
            {m.cached && <span className="inline-flex items-center gap-1 rounded-full bg-brand-100 px-2 py-1 text-[11px] font-semibold text-brand-700"><Zap className="h-3 w-3" />Instant</span>}
            {!m.cached && m.ms != null && <span className="ink-2 text-[11px]">{(m.ms / 1000).toFixed(1)}s</span>}
            {m.sources && m.sources.length > 0 && (
              <button onClick={() => { setShowSrc(!showSrc); track('sources_toggle', { open: !showSrc }); }} aria-expanded={showSrc} className="ink-2 tap-box ml-auto gap-1 rounded-full px-2 py-1 text-[11px] font-medium hover:bg-[var(--surface-2)]">
                <Link2 className="h-3 w-3" />{m.sources.length} source{m.sources.length === 1 ? '' : 's'}<ChevronDown className={`h-3 w-3 transition ${showSrc ? 'rotate-180' : ''}`} />
              </button>
            )}
          </div>
        )}
        {showSrc && (
          <ul className="surface mt-2 space-y-1 rounded-xl p-3 text-xs">
            {(m.sources ?? []).map((s, i) => (
              <li key={i} className="flex min-h-6 items-center gap-2">
                <Link2 className="h-3 w-3 shrink-0 text-brand-500" />
                {s.url ? <a className="truncate font-medium text-brand-600 hover:underline" href={s.url} target="_blank" rel="noopener noreferrer">{s.title || s.url}</a> : <span className="truncate">{s.title || 'School calendar'}</span>}
                <span className="ink-2 ml-auto shrink-0">{s.type === 'calendar' ? 'calendar' : s.similarity ? `${Math.round(s.similarity * 100)}% match` : ''}</span>
              </li>
            ))}
          </ul>
        )}
        {!m.streaming && !m.error && m.content && !m.stopped && <AnswerFeedback m={m} onPatch={onPatch} />}
      </div>
    </div>
  );
}

function IconBtn({ children, label, onClick, active }: { children: React.ReactNode; label: string; onClick: () => void; active?: boolean }) {
  return (
    <button onClick={onClick} title={label} aria-label={label} aria-pressed={active === undefined ? undefined : !!active}
            className={`tap-box h-7 gap-1 rounded-full px-2 text-[11px] font-medium transition ${active ? 'bg-brand-900 text-white' : 'ink-2 hover:bg-[var(--surface-2)]'}`}>
      {children}{label === 'Copied' && label}
    </button>
  );
}
