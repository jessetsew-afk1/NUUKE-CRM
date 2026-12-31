/**
 * Midnight's Search (the "Search" board): a round button in the top bar opens a full-screen layer
 * with a giant title, capsule scopes, white result cards and the floating search pill at the
 * bottom, where the thumb is. It rides above the keyboard on a phone. The classic look's face of the same
 * search is the glass palette in src/shell/SearchPanel.tsx.
 */
import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { useNavigate } from 'react-router-dom';
import clsx from 'clsx';
import { Search as SearchIcon, X } from 'lucide-react';
import { useAuth } from '@/app/auth';
import { useSettings } from '@/data/common';
import { SCOPE_LABEL, cleanTerm, scopesFor, useSearch, type Hit, type Scope, type SearchWho, type Tint } from '@/data/search';
import { FADE_X } from './ui';
import { Layer, RoundButton } from './sheet';

/** The round search button for the Midnight top bar (the team only). */
export function SearchButton() {
  const { profile } = useAuth();
  const [open, setOpen] = useState(false);
  if (!profile || !scopesFor(profile.role).length) return null;
  return (
    <>
      <button type="button" aria-label="Search" title="Search" onClick={() => setOpen(true)}
        className="m-press grid size-11 shrink-0 place-items-center rounded-full bg-[var(--fill)] text-[color:var(--text)]">
        <SearchIcon className="size-[20px]" strokeWidth={2.2} />
      </button>
      <SearchLayer open={open} onClose={() => setOpen(false)} />
    </>
  );
}

/** Each scope's tile colour (both looks). */
export const TILE: Record<Scope, string> = { leads: '#7c5cff', clients: '#2f9e78', projects: '#d9773f', files: '#3b82c4' };
const TINT: Record<Tint, [string, string]> = {
  iris: ['#efeaff', '#4b2fd6'], amber: ['#fff1dc', '#8a4b00'], mint: ['#dcf7ec', '#0f6b4a'], grey: ['#f0f0f3', '#55555d'], red: ['#ffe5e3', '#b3261e'],
};
const RECENT = (id: string) => `nuuke-search-recent:${id}`;
const readRecent = (id: string): string[] => { try { const v = JSON.parse(localStorage.getItem(RECENT(id)) ?? '[]'); return Array.isArray(v) ? v.filter((x) => typeof x === 'string').slice(0, 5) : []; } catch { return []; } };
const saveRecent = (id: string, term: string) => {
  try { localStorage.setItem(RECENT(id), JSON.stringify([term, ...readRecent(id).filter((t) => t.toLowerCase() !== term.toLowerCase())].slice(0, 5))); } catch { /* private mode */ }
};

/** How far the on-screen keyboard covers the bottom of the screen (0 when it's down). */
function useKeyboardInset(on: boolean) {
  const [inset, setInset] = useState(0);
  useEffect(() => {
    const vv = window.visualViewport;
    if (!on || !vv) return;
    const read = () => setInset(Math.max(0, Math.round(window.innerHeight - vv.height - vv.offsetTop)));
    read();
    vv.addEventListener('resize', read);
    vv.addEventListener('scroll', read);
    return () => { vv.removeEventListener('resize', read); vv.removeEventListener('scroll', read); setInset(0); };
  }, [on]);
  return inset;
}

export function SearchLayer({ open, onClose }: { open: boolean; onClose: () => void }) {
  return (
    <Layer open={open} onClose={onClose} label="Search" z={80}>
      {open && <SearchScreen onClose={onClose} />}
    </Layer>
  );
}

/**
 * What both faces of Search share (this one and the classic look's palette, src/shell/SearchPanel.tsx): the box,
 * the pause before it searches, the scopes and their counts, the results best first, and the recent searches.
 */
export function useSearchBox(onClose: () => void) {
  const { profile } = useAuth();
  const settings = useSettings();
  const navigate = useNavigate();
  const [q, setQ] = useState('');
  const [term, setTerm] = useState('');
  const [scope, setScope] = useState<'all' | Scope>('all');
  const [recent, setRecent] = useState<string[]>(() => (profile ? readRecent(profile.id) : []));

  // Search as you type, without a request per keystroke.
  useEffect(() => { const t = window.setTimeout(() => setTerm(q), 250); return () => window.clearTimeout(t); }, [q]);

  const who = useMemo<SearchWho | null>(() => (profile ? {
    id: profile.id, role: profile.role, outreachCloser: !!settings.data && settings.data.outreach_closer_id === profile.id,
  } : null), [profile, settings.data]);
  const scopes = profile ? scopesFor(profile.role) : [];
  const res = useSearch(term, who);
  // Results (or their skeleton) as soon as there's enough typed, even before the pause that sends it.
  const live = cleanTerm(q).length >= 2;
  // Never last search's results for a box that was cleared in between.
  const data = cleanTerm(term).length >= 2 ? res.data : undefined;
  const typing = cleanTerm(q).length >= 2 && (cleanTerm(q) !== cleanTerm(term) || res.isFetching);
  const hits = useMemo(() => {
    const all = data?.hits ?? [];
    const shown = scope === 'all' ? all : all.filter((h) => h.scope === scope);
    // Stable: the best matches first, scopes in chip order among equals.
    return shown.map((h, i) => ({ h, i })).sort((a, b) => b.h.rank - a.h.rank || a.i - b.i).map((x) => x.h);
  }, [data, scope]);

  const go = (h: Hit) => {
    if (profile) saveRecent(profile.id, cleanTerm(q));
    onClose();
    navigate(h.to);
  };
  const chips: { v: 'all' | Scope; label: string; n?: number }[] = [{ v: 'all', label: 'All' }, ...scopes.map((s) => ({ v: s, label: SCOPE_LABEL[s], n: live ? data?.byScope[s] : undefined }))];
  const what = scopes.map((s) => SCOPE_LABEL[s].toLowerCase());
  const placeholder = profile?.role === 'setter' ? 'Name, @handle or practice…'
    : `${scopes.map((s) => SCOPE_LABEL[s]).join(', ')}…`.replace(/^(\w)(.*)$/, (_, a: string, b: string) => a + b.toLowerCase());
  const blurb = profile?.role === 'setter' ? 'Names, @handles and practices across your prospects.' : `Names, businesses, emails and phone numbers across your ${listOf(what)}.`;
  /** A recent search, run again straight away. */
  const again = (t: string) => { setQ(t); setTerm(t); };
  const clear = () => { setQ(''); setTerm(''); };
  const clearRecent = () => { try { localStorage.removeItem(RECENT(profile!.id)); } catch { /* ignore */ } setRecent([]); };
  return { q, setQ, term, scope, setScope, recent, again, clear, clearRecent, scopes, res, live, data, typing, hits, go, chips, placeholder, blurb };
}

function SearchScreen({ onClose }: { onClose: () => void }) {
  const { q, setQ, term, scope, setScope, recent, again, clear, clearRecent, scopes, res, live, data, typing, hits, go, chips, placeholder, blurb } = useSearchBox(onClose);
  const input = useRef<HTMLInputElement>(null);
  const kb = useKeyboardInset(true);

  useEffect(() => { input.current?.focus({ preventScroll: true }); }, []);
  const bottom = kb > 0 ? kb + 10 : undefined;

  return (
    <div className="mx-auto min-h-full max-w-[560px] px-4"
      style={{ paddingTop: 'max(56px, calc(env(safe-area-inset-top) + 16px))', paddingBottom: `calc(${(bottom ?? 0) + 120}px + env(safe-area-inset-bottom))` }}>
      <div className="flex items-center gap-2.5 px-1">
        <h1 className="m-word m-display min-w-0 flex-1 text-[48px] tracking-[-0.05em]">Search</h1>
        <RoundButton label="Close search" tone="white" onClick={onClose}><X className="size-[18px]" strokeWidth={2.6} /></RoundButton>
      </div>

      {scopes.length > 1 && (
        <div role="tablist" aria-label="What to search" className={clsx('no-scrollbar -mx-4 mb-1.5 mt-[18px] flex gap-2 overflow-x-auto px-5 pb-1', FADE_X)}>
          {chips.map((c, i) => {
            const on = scope === c.v;
            return (
              <button key={c.v} type="button" role="tab" aria-selected={on}
                onClick={(e) => { setScope(c.v); e.currentTarget.scrollIntoView({ inline: 'nearest', block: 'nearest', behavior: 'smooth' }); }}
                className={clsx('m-press m-rise flex h-[38px] flex-none items-center gap-1.5 rounded-full border-[1.5px] px-4 text-[14px] font-bold',
                  on ? 'border-white bg-white text-[#0b0b10]' : 'border-white/20 text-white')} style={{ animationDelay: `${0.04 + i * 0.03}s` }}>
                {c.label}{c.n != null && <span className={clsx('text-[12px]', on ? 'text-[#6e6e76]' : 'text-[#8a8a93]')}>{c.n}</span>}
              </button>
            );
          })}
        </div>
      )}

      {!live ? (
        recent.length > 0 ? (
          <div className="mt-[18px]">
            <div className="mx-1 mb-2.5 flex items-baseline justify-between">
              <p className="text-[13px] font-bold text-[#9a9aa3]">Recent</p>
              <button type="button" className="-my-2 h-11 px-1 text-[13px] font-bold text-white" onClick={clearRecent}>Clear</button>
            </div>
            <div className="grid gap-2">
              {recent.map((t, i) => (
                <button key={t} type="button" onClick={() => { again(t); input.current?.focus({ preventScroll: true }); }}
                  className="m-press m-rise flex h-[54px] items-center gap-3 rounded-[22px] bg-[#121215] px-4 text-left text-[16px] font-bold" style={{ animationDelay: `${i * 0.04}s` }}>
                  <SearchIcon className="size-[18px] shrink-0 text-[#6e6e76]" strokeWidth={2.2} /><span className="truncate">{t}</span>
                </button>
              ))}
            </div>
          </div>
        ) : (
          <div className="m-rise px-5 py-14 text-center text-[#9a9aa3]">
            <div className="font-display text-[26px] font-black tracking-[-0.03em] text-white">Find anything</div>
            <div className="mt-1.5 text-[14px] leading-[1.45]">
              {blurb}
            </div>
          </div>
        )
      ) : res.isError && !data ? (
        <div className="m-rise px-5 py-14 text-center text-[#9a9aa3]">
          <div className="font-display text-[26px] font-black tracking-[-0.03em] text-white">Search didn't work</div>
          <div className="mt-1.5 text-[14px]">{(res.error as Error).message}</div>
          <button type="button" onClick={() => void res.refetch()} className="m-press mt-5 h-11 rounded-full bg-white px-5 text-[15px] font-bold text-[#0b0b10]">Try again</button>
        </div>
      ) : !data ? (
        <div className="mt-[18px] grid gap-2" aria-busy>
          <p className="mx-1 mb-1 text-[13px] font-bold text-[#9a9aa3]">Searching…</p>
          {[0, 1, 2, 3].map((i) => <div key={i} className="h-[74px] animate-pulse rounded-[22px] bg-[#121215]" style={{ animationDelay: `${i * 0.12}s` }} />)}
        </div>
      ) : (
        <>
          <p className="mx-1 mb-2.5 mt-[18px] flex items-center gap-2 text-[13px] font-bold text-[#9a9aa3]" aria-live="polite">
            {hits.length} result{hits.length === 1 ? '' : 's'}
            {typing && <span aria-hidden className="size-3 animate-spin rounded-full border-2 border-[#3a3a42] border-t-[#9a9aa3]" />}
          </p>
          <div className={clsx('grid gap-2 transition-opacity duration-200', typing && 'opacity-60')}>
            {hits.map((h, i) => <ResultCard key={`${term}-${h.key}`} hit={h} delay={Math.min(i, 10) * 0.04} onOpen={() => go(h)} />)}
          </div>
          {!hits.length && (
            <div className="m-rise px-5 py-12 text-center text-[#9a9aa3]">
              <div className="break-words font-display text-[26px] font-black tracking-[-0.03em] text-white">Nothing for “{cleanTerm(term)}”</div>
              <div className="mt-1.5 text-[14px]">Try a name, a business or a phone number.</div>
            </div>
          )}
          {data.failed > 0 && hits.length > 0 && <p className="mt-3 text-center text-[13px] text-[#6e6e76]">Some results couldn't load. Type again to retry.</p>}
        </>
      )}

      {/* The floating search pill, kept above the keyboard. */}
      <form role="search" onSubmit={(e) => { e.preventDefault(); input.current?.blur(); }}
        className="fixed inset-x-4 z-10 mx-auto flex h-[60px] max-w-[528px] items-center gap-2.5 rounded-[30px] border border-white/10 bg-[rgba(28,28,33,0.9)] pl-5 pr-2 backdrop-blur-[20px] transition-[bottom] duration-200"
        style={{ bottom: bottom != null ? `${bottom}px` : 'calc(max(16px, env(safe-area-inset-bottom)) + 10px)' }}>
        <SearchIcon className="size-5 shrink-0 text-[#9a9aa3]" strokeWidth={2.2} aria-hidden />
        <label htmlFor="m-search" className="sr-only">Search NUUKE</label>
        <input id="m-search" ref={input} type="search" value={q} onChange={(e) => setQ(e.target.value)} autoFocus enterKeyHint="search"
          autoComplete="off" autoCorrect="off" autoCapitalize="none" spellCheck={false} placeholder={placeholder}
          className="h-full min-w-0 flex-1 border-0 bg-transparent text-[16px] font-semibold text-white outline-none placeholder:text-[#8a8a93] [&::-webkit-search-cancel-button]:hidden" />
        {q && (
          <button type="button" aria-label="Clear search" onClick={() => { clear(); input.current?.focus({ preventScroll: true }); }}
            className="m-press grid size-11 shrink-0 place-items-center rounded-full bg-[#2a2a30] text-white">
            <X className="size-3.5" strokeWidth={3} />
          </button>
        )}
      </form>
    </div>
  );
}

function ResultCard({ hit, delay, onOpen }: { hit: Hit; delay: number; onOpen: () => void }) {
  const [bg, ink] = TINT[hit.tag?.tint ?? 'grey'];
  return (
    <button type="button" onClick={onOpen}
      className="m-press m-rise flex w-full items-center gap-3.5 rounded-[22px] bg-white p-3.5 text-left text-[#0b0b10]" style={{ animationDelay: `${delay}s`, '--press': 0.97 } as CSSProperties}>
      <span aria-hidden className={clsx('grid size-[46px] flex-none place-items-center font-display text-[16px] font-extrabold text-white', hit.round ? 'rounded-full' : 'rounded-[14px]')}
        style={{ background: TILE[hit.scope] }}>{(hit.title.trim()[0] ?? '?').toUpperCase()}</span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[16px] font-bold">{hit.title}</span>
        <span className="mt-0.5 block truncate text-[13px] text-[#6e6e76]">{hit.sub}</span>
      </span>
      {hit.tag && <span className="inline-flex h-[26px] flex-none items-center rounded-full px-2.5 text-[12px] font-extrabold" style={{ background: bg, color: ink }}>{hit.tag.label}</span>}
    </button>
  );
}

const listOf = (xs: string[]) => (xs.length <= 1 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`);
