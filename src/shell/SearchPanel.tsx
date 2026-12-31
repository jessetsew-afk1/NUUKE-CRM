/**
 * Search in the classic look: a search field in the top bar (or ⌘K / Ctrl+K anywhere) opens a glass palette
 * over the page. It is the same search as the phone look's (src/m/Search.tsx): the box, scopes, results and
 * recent searches all come from useSearchBox; only the face differs. ↑ ↓ move, Enter opens, Esc closes.
 */
import { useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import clsx from 'clsx';
import { History, Search as SearchIcon, X } from 'lucide-react';
import { useAuth } from '@/app/auth';
import { SCOPE_LABEL, cleanTerm, scopesFor, type Tint } from '@/data/search';
import { TILE, useSearchBox } from '@/m/Search';
import { useScrollLock } from '@/m/sheet';
import { Button, Empty, Floating, IconButton, Kbd, Pill, Segmented, Skeleton, Spinner, softSpring, type Tone } from '@/ui/kit';

const TONE: Record<Tint, Tone> = { iris: 'iris', amber: 'warn', mint: 'good', grey: 'neutral', red: 'bad' };
const isMac = () => typeof navigator !== 'undefined' && /Mac|iPhone|iPad/i.test(navigator.platform || navigator.userAgent);
const listOf = (xs: string[]) => (xs.length <= 1 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`);

/** Whether this person has anything to search (clients don't). */
export function useCanSearch() {
  const { profile } = useAuth();
  return !!profile && scopesFor(profile.role).length > 0;
}

/** ⌘K / Ctrl+K toggles Search from anywhere in the classic look. */
export function useSearchShortcut(toggle: () => void, on: boolean) {
  const ref = useRef(toggle);
  ref.current = toggle;
  useEffect(() => {
    if (!on) return;
    const k = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'k') { e.preventDefault(); ref.current(); }
    };
    document.addEventListener('keydown', k);
    return () => document.removeEventListener('keydown', k);
  }, [on]);
}

/** The top bar's search field: a glass pill that opens the palette, with its shortcut. */
export function SearchField({ onOpen }: { onOpen: () => void }) {
  const { profile } = useAuth();
  const scopes = profile ? scopesFor(profile.role) : [];
  const mac = isMac();
  return (
    <button type="button" onClick={onOpen} aria-label="Search" aria-keyshortcuts={mac ? 'Meta+K' : 'Control+K'}
      className="glass hidden h-12 w-[min(380px,34vw)] min-w-0 items-center gap-2.5 rounded-[18px] pl-4 pr-2.5 text-left transition-colors hover:bg-[var(--glass-strong)] md:flex">
      <SearchIcon className="text-3 size-[18px] shrink-0" />
      <span className="text-3 min-w-0 flex-1 truncate text-[14px] font-semibold">
        {profile?.role === 'setter' ? 'Search prospects' : `Search ${listOf(scopes.map((s) => SCOPE_LABEL[s].toLowerCase()))}`}
      </span>
      <Kbd>{mac ? '⌘K' : 'Ctrl K'}</Kbd>
    </button>
  );
}

export function SearchPanel({ open, onClose }: { open: boolean; onClose: () => void }) {
  // On document.body, above the sidebar, sheets and the notifications panel.
  return (
    <Floating>
      <AnimatePresence>{open && <Palette key="search" onClose={onClose} />}</AnimatePresence>
    </Floating>
  );
}

function Palette({ onClose }: { onClose: () => void }) {
  const s = useSearchBox(onClose);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const [active, setActive] = useState(0);
  useScrollLock(true);
  useEffect(() => { input.current?.focus({ preventScroll: true }); }, []);
  // Back to the best match whenever the results or the scope change.
  useEffect(() => { setActive(0); }, [s.hits]);
  useEffect(() => { list.current?.querySelector(`[data-i="${active}"]`)?.scrollIntoView({ block: 'nearest' }); }, [active]);

  const showing = s.live && !!s.data;
  const onKey = (e: ReactKeyboardEvent) => {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onClose(); }
    else if (e.key === 'ArrowDown' && showing) { e.preventDefault(); setActive((a) => Math.min(s.hits.length - 1, a + 1)); }
    else if (e.key === 'ArrowUp' && showing) { e.preventDefault(); setActive((a) => Math.max(0, a - 1)); }
    else if (e.key === 'Enter' && e.target === input.current) { e.preventDefault(); open(); }
  };
  const open = () => { const h = s.hits[active]; if (showing && h) s.go(h); };
  const refocus = () => input.current?.focus({ preventScroll: true });

  return (
    <div className="fixed inset-0 z-[90] flex items-start justify-center px-4 pt-[max(24px,11vh)]" onKeyDown={onKey}>
      <motion.div className="absolute inset-0 bg-[var(--scrim)] backdrop-blur-[6px]" onClick={onClose}
        initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} />
      <motion.div role="dialog" aria-modal="true" aria-label="Search"
        initial={{ opacity: 0, y: -14, scale: 0.98 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: -10, scale: 0.98 }} transition={softSpring}
        className="glass-strong relative flex max-h-[min(640px,calc(100dvh-max(24px,11vh)-24px))] w-full max-w-[640px] flex-col overflow-hidden rounded-[30px]">
        <form role="search" onSubmit={(e) => { e.preventDefault(); open(); }} className="flex h-16 shrink-0 items-center gap-3 pl-5 pr-3">
          <SearchIcon className="text-3 size-5 shrink-0" aria-hidden />
          <label htmlFor="c-search" className="sr-only">Search NUUKE</label>
          <input id="c-search" ref={input} type="search" value={s.q} onChange={(e) => s.setQ(e.target.value)} placeholder={s.placeholder}
            autoComplete="off" autoCorrect="off" autoCapitalize="none" spellCheck={false}
            role="combobox" aria-expanded={showing} aria-controls="c-search-results" aria-activedescendant={showing && s.hits[active] ? `c-hit-${active}` : undefined}
            className="h-full min-w-0 flex-1 border-0 bg-transparent text-[17px] font-semibold outline-none placeholder:text-[color:var(--text-3)] [&::-webkit-search-cancel-button]:hidden" />
          {s.typing && <Spinner className="size-4 shrink-0" />}
          {s.q && <IconButton type="button" label="Clear search" className="size-8 rounded-[10px]" onClick={() => { s.clear(); refocus(); }}><X className="size-4" /></IconButton>}
          <Kbd>esc</Kbd>
        </form>

        {s.scopes.length > 1 && (
          <div className="hairline shrink-0 border-t px-4 py-3">
            <Segmented value={s.scope} onChange={(v) => { s.setScope(v); refocus(); }}
              options={s.chips.map((c) => ({ value: c.v, label: <>{c.label}{c.n != null && <span className="text-3 tabular ml-1.5 text-[12px]">{c.n}</span>}</> }))} />
          </div>
        )}

        <div ref={list} className="hairline scroll-y min-h-0 flex-1 border-t p-2">
          {!s.live ? (
            s.recent.length > 0 ? (
              <div className="px-1 pb-1 pt-1.5">
                <div className="flex items-center justify-between px-2 pb-1">
                  <span className="text-3 text-[11px] font-bold uppercase tracking-[0.14em]">Recent</span>
                  <Button size="sm" variant="ghost" onClick={() => { s.clearRecent(); refocus(); }}>Clear</Button>
                </div>
                {s.recent.map((t) => (
                  <button key={t} type="button" onClick={() => { s.again(t); refocus(); }}
                    className="flex w-full items-center gap-3 rounded-[14px] px-3 py-2.5 text-left text-[14px] font-semibold hover:bg-[var(--fill)]">
                    <History className="text-3 size-4 shrink-0" /><span className="truncate">{t}</span>
                  </button>
                ))}
              </div>
            ) : (
              <Empty title="Find anything" body={s.blurb}
                art={<span className="grid size-14 place-items-center rounded-[18px] bg-iris/15 text-iris"><SearchIcon className="size-6" /></span>} />
            )
          ) : s.res.isError && !s.data ? (
            <Empty title="Search didn't work" body={(s.res.error as Error).message} action={<Button variant="primary" onClick={() => void s.res.refetch()}>Try again</Button>} />
          ) : !s.data ? (
            <div className="grid gap-1.5 p-1" aria-busy>
              {[0, 1, 2, 3, 4].map((i) => <Skeleton key={i} className="h-[60px] rounded-[16px]" />)}
            </div>
          ) : s.hits.length ? (
            <div id="c-search-results" role="listbox" aria-label="Results" className={clsx('grid gap-0.5 transition-opacity duration-200', s.typing && 'opacity-60')}>
              {s.hits.map((h, i) => {
                const on = i === active;
                return (
                  <button key={`${s.term}-${h.key}`} id={`c-hit-${i}`} data-i={i} type="button" role="option" aria-selected={on} tabIndex={-1}
                    onMouseMove={() => { if (!on) setActive(i); }} onClick={() => s.go(h)}
                    className={clsx('flex w-full items-center gap-3 rounded-[16px] px-3 py-2.5 text-left transition-colors', on ? 'bg-[var(--fill-2)]' : 'hover:bg-[var(--fill)]')}>
                    <span aria-hidden className={clsx('grid size-10 flex-none place-items-center text-[15px] font-extrabold text-white', h.round ? 'rounded-full' : 'rounded-[12px]')}
                      style={{ background: TILE[h.scope] }}>{(h.title.trim()[0] ?? '?').toUpperCase()}</span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[14px] font-bold">{h.title}</span>
                      <span className="text-2 block truncate text-[13px]">{h.sub}</span>
                    </span>
                    {h.tag && <Pill tone={TONE[h.tag.tint]} className="shrink-0">{h.tag.label}</Pill>}
                  </button>
                );
              })}
            </div>
          ) : (
            <Empty title={<span className="break-words">Nothing for “{cleanTerm(s.term)}”</span>} body="Try a name, a business or a phone number." />
          )}
          {showing && s.data!.failed > 0 && s.hits.length > 0 && <p className="text-3 px-3 py-2 text-center text-[12px]">Some results couldn't load. Type again to retry.</p>}
        </div>

        <div className="hairline text-3 flex shrink-0 items-center gap-4 border-t px-5 py-2.5 text-[12px] font-semibold">
          {showing && s.hits.length ? (
            <>
              <span className="flex items-center gap-1.5"><Kbd>↑</Kbd><Kbd>↓</Kbd>to move</span>
              <span className="flex items-center gap-1.5"><Kbd>↵</Kbd>to open</span>
            </>
          ) : <span className="flex items-center gap-1.5"><Kbd>{isMac() ? '⌘K' : 'Ctrl K'}</Kbd>opens search from any page</span>}
          <span className="tabular ml-auto" aria-live="polite">{showing ? `${s.hits.length} result${s.hits.length === 1 ? '' : 's'}` : ''}</span>
        </div>
      </motion.div>
    </div>
  );
}
