/**
 * Drop-in holiday snow for the websites (nuuke.us, nuuke.marketing,
 * storyandhouse.us). Built to public/xmas-snow.js with `npm run build:snow`.
 *
 *   <script src="/xmas-snow.js" defer
 *     data-ledges=".pill-track"  CSS selectors the snow settles on (optional)
 *     data-back-z="0"            stacking order of the falling flakes
 *     data-front-z="61"          stacking order of drifts and snowballs: just above the ledges
 *     data-theme="dark"></script> dark: white flakes; light: soft grey-blue ones
 *
 * Runs 1 Dec – 6 Jan. ?snow=1 shows it out of season; ?snow=0 turns it off on that device.
 */
import { inSnowSeason, setSnowWanted, snowWanted, startSnow } from './snow';

const me = document.currentScript as HTMLScriptElement | null;
const cfg = me?.dataset ?? {};
const num = (v: string | undefined, d: number) => (v !== undefined && v !== '' && Number.isFinite(Number(v)) ? Number(v) : d);

function boot() {
  let q: string | null = null;
  try { q = new URLSearchParams(location.search).get('snow'); } catch { /* ignore */ }
  if (q === '0') setSnowWanted(false);
  if (q === '1') setSnowWanted(true);
  if (!snowWanted() || (q !== '1' && !inSnowSeason())) return;

  const snow = startSnow({
    backZ: num(cfg.backZ, 0),
    frontZ: num(cfg.frontZ, 2147483000),
    theme: cfg.theme === 'light' ? 'light' : 'dark',
    density: cfg.density ? num(cfg.density, 5) : undefined,
  });
  const selector = cfg.ledges?.trim();
  if (!selector) return;

  // Pages that change without a reload swap these elements in and out, so keep looking.
  const live = new Map<Element, () => void>();
  const scan = () => {
    for (const [el, off] of live) if (!el.isConnected) { off(); live.delete(el); }
    let found: NodeListOf<Element>;
    try { found = document.querySelectorAll(selector); } catch { return; }
    for (const el of found) {
      if (live.has(el)) continue;
      const cs = getComputedStyle(el);
      const h = el.getBoundingClientRect().height;
      live.set(el, snow.addLedge(el, {
        radius: parseFloat(cs.borderTopLeftRadius) || 0,
        depth: h > 0 ? Math.max(7, Math.min(13, h * 0.3)) : undefined,
      }));
    }
  };
  scan();
  let pending = 0;
  new MutationObserver(() => {
    if (!pending) pending = window.setTimeout(() => { pending = 0; scan(); }, 300);
  }).observe(document.body, { childList: true, subtree: true });
}

if (document.body) boot();
else document.addEventListener('DOMContentLoaded', boot, { once: true });
