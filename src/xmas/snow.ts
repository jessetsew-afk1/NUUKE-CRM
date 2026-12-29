/**
 * Holiday snow: flakes drift down the page and settle on "ledges" (a card, a
 * tab bar, a button). Press on the snow to scoop a snowball, drag along the
 * drift to roll it bigger, and drop one ball on another to build a snowman
 * (he gets a face, a carrot and stick arms).
 *
 * No dependencies and no framework, so the CRM and the websites share this
 * file. Everything is drawn on two fixed canvases that never catch clicks
 * (the page underneath keeps working); only a press that starts on snow is
 * taken. Pauses when the tab is hidden, thins out on phones, and holds still
 * for people who ask for reduced motion.
 */

export type SnowTheme = 'dark' | 'light' | (() => 'dark' | 'light');

export interface SnowOptions {
  /** Flakes per 100,000 px² of screen. 0 turns falling snow off. */
  density?: number;
  /** Stacking order of the flakes behind (or in front of) the page. */
  backZ?: number;
  /** Stacking order of the drifts and snowballs (above the ledges). */
  frontZ?: number;
  /** White flakes on dark pages, soft grey-blue on light ones. */
  theme?: SnowTheme;
}

export interface LedgeOptions {
  /** Corner radius of the element, so the drift follows its rounded corners. */
  radius?: number;
  /** Deepest the drift grows, in px. */
  depth?: number;
}

export interface Snow {
  addLedge(el: Element, opts?: LedgeOptions): () => void;
  stop(): void;
}

/* ----------------------------------------------------------------- season */

/** 1 December to 6 January (local time). */
export function inSnowSeason(d = new Date()) {
  const m = d.getMonth();
  return m === 11 || (m === 0 && d.getDate() <= 6);
}

const OFF_KEY = 'nuuke-snow-off';
export function snowWanted() {
  try { return localStorage.getItem(OFF_KEY) !== '1'; } catch { return true; }
}
export function setSnowWanted(on: boolean) {
  try { if (on) localStorage.removeItem(OFF_KEY); else localStorage.setItem(OFF_KEY, '1'); } catch { /* private mode */ }
}

/* ------------------------------------------------------------------ types */

interface Flake { x: number; y: number; r: number; vy: number; ph: number; sw: number; a: number }
interface Ledge {
  /** The corner radius asked for, and the one in use (never more than half the element). */
  el: Element; want: number; radius: number; depth: number;
  left: number; top: number; width: number; visible: boolean;
  /** Whether something is drawn over it, and the frame that was last checked. */
  under: boolean; checkedAt: number;
  /** Snow depth per column, and the depth it slowly grows back to. */
  h: Float32Array; rest: Float32Array; col: number;
}
interface Ball {
  ledge: Ledge;
  /** Centre, relative to the ledge's top-left corner. */
  x: number; y: number; r: number;
  vx: number; vy: number;
  held: boolean; rot: number; still: number;
  /** Set each frame: the ball it rests on, and its place in a snowman. */
  below: Ball | null; role: 'none' | 'head' | 'body' | 'base';
}

const COL = 3;
const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));

/* ----------------------------------------------------------------- engine */

export function startSnow(options: SnowOptions = {}): Snow {
  const coarse = matchMedia('(pointer: coarse)').matches;
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const density = options.density ?? 5;
  const themeOf = (): 'dark' | 'light' => (typeof options.theme === 'function' ? options.theme() : options.theme ?? 'dark');

  const mk = (z: number) => {
    const c = document.createElement('canvas');
    c.setAttribute('aria-hidden', 'true');
    c.style.cssText = `position:fixed;inset:0;width:100vw;height:100vh;pointer-events:none;z-index:${z};contain:strict`;
    document.body.appendChild(c);
    return c;
  };
  const back = mk(options.backZ ?? 0);
  const front = mk(options.frontZ ?? 40);
  const bctx = back.getContext('2d')!;
  const fctx = front.getContext('2d')!;

  let W = 0, H = 0, dpr = 1, frameNo = 0;
  const flakes: Flake[] = [];
  const ledges: Ledge[] = [];
  const balls: Ball[] = [];
  const puffs: { x: number; y: number; vx: number; vy: number; life: number }[] = [];
  let celebrated = new WeakSet<Ball>();

  const newFlake = (top: boolean): Flake => {
    const r = 0.6 + Math.random() ** 2 * 1.8;
    return { x: Math.random() * W, y: top ? -4 - Math.random() * 30 : Math.random() * H, r, vy: 0.22 + r * 0.24 + Math.random() * 0.1, ph: Math.random() * 6.28, sw: 0.4 + Math.random() * 0.8, a: 0.35 + Math.random() * 0.5 };
  };
  const resize = () => {
    dpr = Math.min(devicePixelRatio || 1, coarse ? 1.5 : 2);
    W = innerWidth; H = innerHeight;
    for (const c of [back, front]) { c.width = Math.round(W * dpr); c.height = Math.round(H * dpr); }
    const want = still ? 0 : Math.round(((W * H) / 100000) * density * (coarse ? 0.6 : 1));
    while (flakes.length < want) flakes.push(newFlake(false));
    flakes.length = Math.min(flakes.length, want);
  };
  resize();
  addEventListener('resize', resize);

  /* --- ledges */
  const measure = (l: Ledge) => {
    const rect = l.el.getBoundingClientRect();
    const el = l.el as HTMLElement & { checkVisibility?: (o?: object) => boolean };
    // Faded out or hidden counts as gone, so no snow sits on something you can't see.
    const shown = el.checkVisibility ? el.checkVisibility({ opacityProperty: true, visibilityProperty: true }) : true;
    l.visible = rect.width > 40 && rect.height > 0 && rect.bottom > 0 && rect.top < H && shown;
    l.left = rect.left; l.top = rect.top;
    if (rect.height > 0) l.radius = Math.min(l.want, rect.height / 2, rect.width / 2);
    if (Math.abs(rect.width - l.width) > 1) {
      const n = Math.max(4, Math.round(rect.width / COL));
      const old = l.h; const h = new Float32Array(n);
      for (let i = 0; i < n; i++) h[i] = old.length ? old[Math.min(old.length - 1, Math.floor((i / n) * old.length))] : 0;
      l.h = h; l.width = rect.width; l.col = rect.width / n;
      // A thick, even cap with a gentle wave, like fresh snow on a table.
      l.rest = new Float32Array(n);
      for (let i = 0; i < n; i++) {
        l.rest[i] = cap(l, i) * clamp(0.84 + 0.06 * Math.sin(i * 0.17) + 0.04 * Math.sin(i * 0.41 + 1.7), 0, 1);
        h[i] = Math.min(h[i], cap(l, i));
      }
    }
    // A menu, drawer or loading screen drawn over it hides its snow too (checked ten times a second).
    if (l.visible) {
      if (l.checkedAt < 0 || frameNo - l.checkedAt >= 6) { l.under = covered(l, l.width / 2); l.checkedAt = frameNo; }
      if (l.under) l.visible = false;
    }
  };
  /** Where the snow starts and ends: a little way down each rounded corner. */
  const endOf = (l: Ledge) => {
    // Where the corner has curved about 7px down: further round, snow would slide off.
    const r = l.radius, d = Math.min(r * 0.35, 7);
    return r - Math.sqrt(Math.max(0, r * r - (r - d) * (r - d)));
  };
  /** How far the element's top edge has dropped at x, following its rounded corners. */
  const dropAt = (l: Ledge, x: number) => {
    const e = Math.min(x, l.width - x);
    if (e >= l.radius) return 0;
    const d = l.radius - Math.max(0, e);
    return l.radius - Math.sqrt(Math.max(0, l.radius * l.radius - d * d));
  };
  /** The deepest the drift may be at column i: full depth, ending in a soft rounded nose on each corner. */
  const cap = (l: Ledge, i: number) => {
    const x = (i + 0.5) * l.col;
    const e = Math.min(x, l.width - x) - endOf(l);
    if (e <= 0) return 0;
    return l.depth * (0.45 + 0.55 * Math.sqrt(clamp(e / (l.depth * 1.3), 0, 1)));
  };
  /** Top of the snow at x, relative to the element's top (negative is above it). */
  const surface = (l: Ledge, x: number) => {
    if (x < 0 || x > l.width) return 0;
    const f = x / l.col - 0.5;
    const i = clamp(Math.floor(f), 0, l.h.length - 1), j = clamp(i + 1, 0, l.h.length - 1);
    const t = clamp(f - i, 0, 1);
    return dropAt(l, x) - (l.h[i] * (1 - t) + l.h[j] * t);
  };
  const addSnow = (l: Ledge, x: number, amount: number, spread = 3) => {
    const c = Math.round(x / l.col - 0.5);
    for (let k = -spread; k <= spread; k++) {
      const i = c + k; if (i < 0 || i >= l.h.length) continue;
      const w = (1 - Math.abs(k) / (spread + 1)) / (spread + 1);
      l.h[i] = clamp(l.h[i] + amount * w, 0, cap(l, i));
    }
  };
  /** Takes up to `want` px·cols of snow from under x; returns what it got. */
  const takeSnow = (l: Ledge, x: number, halfWidth: number, want: number) => {
    const a = clamp(Math.floor((x - halfWidth) / l.col), 0, l.h.length - 1), b = clamp(Math.ceil((x + halfWidth) / l.col), 0, l.h.length - 1);
    let got = 0;
    for (let i = a; i <= b && got < want; i++) {
      const take = Math.min(l.h[i] - 1.5, (want - got) / (b - a + 1) + 0.2);
      if (take > 0) { l.h[i] -= take; got += take; }
    }
    return got;
  };

  const addLedge = (el: Element, opts: LedgeOptions = {}) => {
    const l: Ledge = { el, want: opts.radius ?? 24, radius: opts.radius ?? 24, depth: opts.depth ?? (coarse ? 11 : 13), left: 0, top: 0, width: 0, visible: false, h: new Float32Array(0), rest: new Float32Array(0), col: COL, under: false, checkedAt: -1 };
    measure(l);
    // It has already been snowing for a while.
    l.h.set(l.rest);
    ledges.push(l);
    return () => {
      const at = ledges.indexOf(l); if (at >= 0) ledges.splice(at, 1);
      for (let i = balls.length - 1; i >= 0; i--) if (balls[i].ledge === l) balls.splice(i, 1);
    };
  };

  /* --- pointer: only a press on snow is ours */
  let held: Ball | null = null;
  let px = 0, py = 0, lastX = 0, lastY = 0, pvx = 0, pvy = 0;
  /**
   * Something drawn over the element (a loading screen, a menu, a dialog) hides
   * its snow, so a press there belongs to whatever is on top.
   */
  const covered = (l: Ledge, x: number) => {
    const hx = clamp(l.left + x, l.left + l.radius + 1, l.left + l.width - l.radius - 1);
    const hit = document.elementFromPoint(hx, l.top + clamp(l.radius * 0.5, 3, 8));
    return !!hit && hit !== l.el && !l.el.contains(hit) && !hit.contains(l.el);
  };
  const INTERACTIVE = 'a,button,input,textarea,select,label,summary,[role="button"],[role="link"],[contenteditable="true"]';
  const ballAt = (x: number, y: number) => {
    for (let i = balls.length - 1; i >= 0; i--) {
      const b = balls[i]; const l = b.ledge;
      if (!l.visible) continue;
      if (Math.hypot(l.left + b.x - x, l.top + b.y - y) < b.r + (coarse ? 10 : 5)) return covered(l, b.x) ? null : b;
    }
    return null;
  };
  const driftAt = (x: number, y: number) => {
    for (const l of ledges) {
      if (!l.visible) continue;
      const lx = x - l.left;
      if (lx < 0 || lx > l.width) continue;
      const s = surface(l, lx), base = dropAt(l, lx);
      if (!(y > l.top + s - (coarse ? 12 : 6) && y < l.top + base + 2 && base - s > 2)) continue;
      if (covered(l, lx)) continue;
      // A link or button just above the element still gets its press.
      const under = document.elementFromPoint(x, y);
      if (under && !l.el.contains(under) && under.closest(INTERACTIVE)) continue;
      return l;
    }
    return null;
  };
  const onDown = (e: PointerEvent) => {
    if (e.button > 0 || held) return;
    let b = ballAt(e.clientX, e.clientY);
    if (!b) {
      const l = driftAt(e.clientX, e.clientY);
      if (!l) return;
      const lx = e.clientX - l.left;
      if (balls.length >= 7) balls.shift();
      takeSnow(l, lx, 8, 10);
      b = { ledge: l, x: lx, y: Math.min(e.clientY - l.top, surface(l, lx) - 5), r: 5.5, vx: 0, vy: 0, held: true, rot: 0, still: 0, below: null, role: 'none' };
      balls.push(b);
      puff(l.left + lx, l.top + surface(l, lx), 5);
    }
    e.preventDefault(); e.stopPropagation();
    eatClick = true;
    held = b; b.held = true; b.still = 0;
    px = lastX = e.clientX; py = lastY = e.clientY; pvx = pvy = 0;
    document.documentElement.style.cursor = 'grabbing';
    document.documentElement.style.userSelect = 'none';
    ensureRunning();
  };
  const onMove = (e: PointerEvent) => {
    if (held) { px = e.clientX; py = e.clientY; e.preventDefault(); return; }
    if (e.pointerType !== 'mouse') return;
    const over = !!(ballAt(e.clientX, e.clientY) || driftAt(e.clientX, e.clientY));
    const want = over ? 'grab' : '';
    if (document.documentElement.style.cursor !== want) document.documentElement.style.cursor = want;
  };
  let eatClick = false;
  const onClick = (e: MouseEvent) => { if (eatClick) { eatClick = false; e.preventDefault(); e.stopPropagation(); } };
  const onUp = () => {
    setTimeout(() => { eatClick = false; }, 0);
    if (!held) return;
    held.held = false;
    held.vx = clamp(pvx, -14, 14); held.vy = clamp(pvy, -14, 14);
    held = null;
    document.documentElement.style.cursor = '';
    document.documentElement.style.userSelect = '';
  };
  // A touch that starts on snow must not scroll the page.
  const onTouch = (e: TouchEvent) => {
    const t = e.touches[0];
    if (e.cancelable && t && (ballAt(t.clientX, t.clientY) || driftAt(t.clientX, t.clientY))) e.preventDefault();
  };
  addEventListener('pointerdown', onDown, { capture: true });
  addEventListener('pointermove', onMove, { capture: true, passive: false });
  addEventListener('pointerup', onUp, { capture: true });
  addEventListener('pointercancel', onUp, { capture: true });
  addEventListener('touchstart', onTouch, { capture: true, passive: false });
  addEventListener('click', onClick, { capture: true });

  /* --- effects */
  function puff(x: number, y: number, n: number) {
    if (still) return;
    for (let i = 0; i < n; i++) puffs.push({ x, y, vx: (Math.random() - 0.5) * 2.2, vy: -Math.random() * 1.8 - 0.4, life: 1 });
  }

  /* --- simulation */
  let wind = 0, windTo = 0, t = 0;
  const step = (dt: number) => {
    t += dt; frameNo++;
    if (Math.random() < 0.004 * dt) windTo = (Math.random() - 0.5) * 0.5;
    wind += (windTo - wind) * 0.01 * dt;

    for (const l of ledges) {
      measure(l);
      // Snow keeps falling, so a scooped-out dip slowly fills back in.
      for (let i = 0; i < l.h.length; i++) if (l.h[i] < l.rest[i]) l.h[i] = Math.min(l.rest[i], l.h[i] + 0.012 * dt);
    }

    // Flakes fall, sway, and settle on any drift they land on.
    for (const f of flakes) {
      f.y += f.vy * dt;
      f.x += (Math.sin(t * 0.02 * f.sw + f.ph) * 0.35 + wind) * dt;
      let landed = false;
      for (const l of ledges) {
        if (!l.visible) continue;
        const lx = f.x - l.left;
        if (lx < 0 || lx > l.width) continue;
        const s = l.top + surface(l, lx);
        if (f.y >= s && f.y < l.top + dropAt(l, lx) + 8) { addSnow(l, lx, f.r * 2); landed = true; break; }
      }
      if (landed || f.y > H + 6) Object.assign(f, newFlake(true));
      if (f.x < -10) f.x = W + 8; else if (f.x > W + 10) f.x = -8;
    }

    // Snowballs.
    for (const b of balls) {
      const l = b.ledge;
      if (b.held) {
        const tx = px - l.left, ty = py - l.top;
        const nx = b.x + (tx - b.x) * Math.min(1, 0.35 * dt), ny = b.y + (ty - b.y) * Math.min(1, 0.35 * dt);
        const moved = Math.hypot(nx - b.x, ny - b.y);
        const s = surface(l, nx);
        // Rolling along the drift picks up snow and grows the ball.
        if (ny + b.r > s - 3 && nx > 0 && nx < l.width && b.r < (coarse ? 18 : 22)) {
          // The snow it picks up adds to its area, so the bigger it gets, the slower it grows.
          const got = takeSnow(l, nx, b.r * 0.7, moved * 0.9);
          b.r = Math.min(coarse ? 18 : 22, Math.sqrt(b.r * b.r + got));
        }
        b.rot += (nx - b.x) / b.r;
        b.x = nx; b.y = Math.min(ny, s - b.r + 2);
        b.vx = b.vy = 0; b.still = 0;
        // How fast the pointer is moving, so a released ball keeps some of it.
        pvx = pvx * 0.5 + ((px - lastX) / dt) * 0.5; pvy = pvy * 0.5 + ((py - lastY) / dt) * 0.5;
        lastX = px; lastY = py;
        continue;
      }
      b.vy += 0.42 * dt;
      b.vx *= 0.995;
      b.x += b.vx * dt; b.y += b.vy * dt;
      b.rot += (b.vx * dt) / b.r;
      if (b.x > -b.r * 0.3 && b.x < l.width + b.r * 0.3) {
        const s = surface(l, clamp(b.x, 0, l.width));
        if (b.y + b.r > s) {
          b.y = s - b.r;
          if (b.vy > 1.2) puff(l.left + b.x, l.top + s, 3);
          b.vy = b.vy > 0 ? -b.vy * 0.12 : b.vy;
          b.vx *= 0.82;
          const slope = (surface(l, clamp(b.x + 4, 0, l.width)) - surface(l, clamp(b.x - 4, 0, l.width))) / 8;
          b.vx += slope * 0.25 * dt;
          if (Math.abs(b.vy) < 0.5) b.vy = 0;
        }
      }
      if (Math.abs(b.vx) < 0.02) b.vx = 0;
    }

    // Balls rest on each other; snow is sticky, so a ball dropped near the top of
    // another slides to its middle and stays.
    for (let pass = 0; pass < 3; pass++) {
      for (let i = 0; i < balls.length; i++) for (let j = i + 1; j < balls.length; j++) {
        const a = balls[i], c = balls[j];
        if (a.ledge !== c.ledge) continue;
        const dx = c.x - a.x, dy = c.y - a.y, d = Math.hypot(dx, dy) || 0.01, min = a.r + c.r - 1;
        if (d >= min) continue;
        const nx = dx / d, ny = dy / d, over = min - d;
        const ma = a.held ? 1e6 : a.r * a.r, mc = c.held ? 1e6 : c.r * c.r, tot = ma + mc;
        a.x -= nx * over * (mc / tot); a.y -= ny * over * (mc / tot);
        c.x += nx * over * (ma / tot); c.y += ny * over * (ma / tot);
        const rel = (c.vx - a.vx) * nx + (c.vy - a.vy) * ny;
        if (rel < 0) {
          const imp = -rel * 1.05;
          if (!a.held) { a.vx -= nx * imp * (mc / tot); a.vy -= ny * imp * (mc / tot); }
          if (!c.held) { c.vx += nx * imp * (ma / tot); c.vy += ny * imp * (ma / tot); }
        }
        const top = ny > 0 ? a : c, under = ny > 0 ? c : a;
        if (!top.held && Math.abs(nx) < 0.85) {
          top.vx = top.vx * 0.7 + (under.x - top.x) * 0.06 * dt;
          if (top.vy > 0) top.vy *= 0.5;
        }
      }
    }

    // Who stands on whom: a chain of shrinking balls is a snowman.
    for (const b of balls) { b.below = null; b.role = 'none'; }
    for (const b of balls) {
      for (const u of balls) {
        if (u === b || u.ledge !== b.ledge || u.y <= b.y) continue;
        const d = Math.hypot(u.x - b.x, u.y - b.y);
        if (d < u.r + b.r + 2 && Math.abs(u.x - b.x) < u.r * 0.7 && b.r <= u.r * 1.08) { b.below = u; break; }
      }
    }
    for (const b of balls) {
      if (b.held || balls.some((o) => o.below === b)) continue;
      const chain: Ball[] = [b];
      let u = b.below;
      while (u && chain.length < 4 && !chain.includes(u)) { chain.push(u); u = u.below; }
      if (chain.length >= 2) {
        chain[0].role = 'head';
        chain[1].role = 'body';
        if (chain[2]) chain[2].role = 'base';
        if (!celebrated.has(chain[0])) {
          celebrated.add(chain[0]);
          const h = chain[0];
          for (let k = 0; k < 14; k++) puffs.push({ x: h.ledge.left + h.x, y: h.ledge.top + h.y - h.r, vx: Math.cos(k * 0.45) * 2.4, vy: Math.sin(k * 0.45) * 2.4 - 1, life: 1.2 });
        }
      }
    }

    // Balls that rolled off the edge fall away.
    for (let i = balls.length - 1; i >= 0; i--) {
      const b = balls[i];
      if (b.ledge.top + b.y - b.r > H + 40 || !document.contains(b.ledge.el)) balls.splice(i, 1);
    }

    for (let i = puffs.length - 1; i >= 0; i--) {
      const p = puffs[i]; p.x += p.vx * dt; p.y += p.vy * dt; p.vy += 0.08 * dt; p.life -= 0.03 * dt;
      if (p.life <= 0) puffs.splice(i, 1);
    }
  };

  /* --- drawing */
  const draw = () => {
    const dark = themeOf() === 'dark';
    bctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    fctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    bctx.clearRect(0, 0, W, H);
    fctx.clearRect(0, 0, W, H);

    bctx.fillStyle = dark ? '#ffffff' : '#9aa6bd';
    for (const f of flakes) {
      bctx.globalAlpha = f.a * (dark ? 0.85 : 0.6);
      bctx.beginPath(); bctx.arc(f.x, f.y, f.r, 0, 6.2832); bctx.fill();
    }
    bctx.globalAlpha = 1;

    for (const l of ledges) {
      if (!l.visible || !l.h.length) continue;
      const g = fctx.createLinearGradient(0, l.top - l.depth, 0, l.top + 2);
      g.addColorStop(0, '#ffffff'); g.addColorStop(0.75, '#f7f9fc'); g.addColorStop(1, dark ? '#dde4ee' : '#e6ebf2');
      const x0 = endOf(l), x1 = l.width - x0;
      const b0 = l.top + dropAt(l, x0) + 1.5, b1 = l.top + dropAt(l, x1) + 1.5;
      fctx.beginPath();
      fctx.moveTo(l.left + x0, b0);
      let prevX = 0, prevY = 0, first = true;
      for (let i = 0; i < l.h.length; i++) {
        const lx = (i + 0.5) * l.col;
        if (lx <= x0 || lx >= x1) continue;
        const x = l.left + lx, y = l.top + dropAt(l, lx) - l.h[i];
        // Each end is a rounded nose sitting on the corner.
        if (first) fctx.quadraticCurveTo(l.left + x0 - 1.5, y, x, y);
        else fctx.quadraticCurveTo(prevX, prevY, (prevX + x) / 2, (prevY + y) / 2);
        prevX = x; prevY = y; first = false;
      }
      if (!first) { fctx.lineTo(prevX, prevY); fctx.quadraticCurveTo(l.left + x1 + 1.5, prevY, l.left + x1, b1); }
      // Underneath, the snow follows the element's top edge and corners.
      for (let x = x1; x > x0; x -= 3) fctx.lineTo(l.left + x, l.top + dropAt(l, x) + 1.5);
      fctx.lineTo(l.left + x0, b0);
      fctx.closePath();
      fctx.shadowColor = dark ? 'rgba(0,0,0,0.25)' : 'rgba(40,50,80,0.16)';
      fctx.shadowBlur = 6; fctx.shadowOffsetY = 1;
      fctx.fillStyle = g; fctx.fill();
      fctx.shadowColor = 'transparent'; fctx.shadowBlur = 0; fctx.shadowOffsetY = 0;
    }

    for (const b of balls) {
      const l = b.ledge; if (!l.visible) continue;
      const x = l.left + b.x, y = l.top + b.y;
      // Soft contact shadow.
      fctx.fillStyle = dark ? 'rgba(0,0,0,0.18)' : 'rgba(40,50,80,0.12)';
      fctx.beginPath(); fctx.ellipse(x, y + b.r * 0.92, b.r * 0.8, b.r * 0.18, 0, 0, 6.2832); fctx.fill();
      const g = fctx.createRadialGradient(x - b.r * 0.35, y - b.r * 0.4, b.r * 0.1, x, y, b.r);
      g.addColorStop(0, '#ffffff'); g.addColorStop(0.7, '#f1f5fa'); g.addColorStop(1, dark ? '#cdd8e6' : '#d9e1ec');
      fctx.fillStyle = g;
      fctx.beginPath(); fctx.arc(x, y, b.r, 0, 6.2832); fctx.fill();
      if (!dark) { fctx.strokeStyle = 'rgba(40,50,80,0.08)'; fctx.lineWidth = 1; fctx.stroke(); }
      if (b.role === 'none' && b.r > 9) {
        // A couple of lumps that turn as it rolls.
        fctx.fillStyle = 'rgba(160,175,195,0.18)';
        for (let k = 0; k < 2; k++) {
          const a = b.rot + k * 2.6;
          fctx.beginPath(); fctx.arc(x + Math.cos(a) * b.r * 0.5, y + Math.sin(a) * b.r * 0.5, b.r * 0.12, 0, 6.2832); fctx.fill();
        }
      }
    }
    // Faces and arms on top of all balls.
    for (const b of balls) {
      const l = b.ledge; if (!l.visible) continue;
      const x = l.left + b.x, y = l.top + b.y, r = b.r;
      if (b.role === 'head') {
        fctx.fillStyle = '#1b1b22';
        for (const s of [-1, 1]) { fctx.beginPath(); fctx.arc(x + s * r * 0.3, y - r * 0.16, Math.max(1.1, r * 0.09), 0, 6.2832); fctx.fill(); }
        fctx.fillStyle = '#f08a24';
        fctx.beginPath(); fctx.moveTo(x - r * 0.02, y + r * 0.02); fctx.lineTo(x + r * 0.55, y + r * 0.12); fctx.lineTo(x - r * 0.02, y + r * 0.2); fctx.closePath(); fctx.fill();
        fctx.fillStyle = 'rgba(27,27,34,0.75)';
        for (let k = -2; k <= 2; k++) { fctx.beginPath(); fctx.arc(x + k * r * 0.13, y + r * 0.42 - k * k * r * 0.03, Math.max(0.7, r * 0.045), 0, 6.2832); fctx.fill(); }
      } else if (b.role === 'body') {
        fctx.strokeStyle = '#6b4a2f'; fctx.lineWidth = Math.max(1.4, r * 0.08); fctx.lineCap = 'round';
        for (const s of [-1, 1]) {
          const sx = x + s * r * 0.88, sy = y - r * 0.15, ex = x + s * r * 1.75, ey = y - r * 0.75;
          const mx = sx + (ex - sx) * 0.6, my = sy + (ey - sy) * 0.6;
          fctx.beginPath(); fctx.moveTo(sx, sy); fctx.lineTo(ex, ey);
          fctx.moveTo(mx, my); fctx.lineTo(mx + s * r * 0.3, my - r * 0.28);
          fctx.stroke();
        }
        fctx.fillStyle = '#1b1b22';
        for (const k of [-0.25, 0.15]) { fctx.beginPath(); fctx.arc(x, y + k * r, Math.max(1, r * 0.08), 0, 6.2832); fctx.fill(); }
      }
    }

    fctx.fillStyle = '#ffffff';
    for (const p of puffs) {
      fctx.globalAlpha = Math.max(0, Math.min(1, p.life)) * 0.9;
      fctx.beginPath(); fctx.arc(p.x, p.y, 1.6, 0, 6.2832); fctx.fill();
    }
    fctx.globalAlpha = 1;
  };

  /* --- loop: runs only while there is something to animate */
  let raf = 0, last = 0, stopped = false;
  const busy = () => !still || held !== null || puffs.length > 0 || balls.some((b) => b.vx !== 0 || b.vy !== 0);
  const frame = (now: number) => {
    raf = 0;
    if (stopped || document.hidden) return;
    // Pages that swap out the whole <body> on navigation take the canvases with them.
    if (!front.isConnected) document.body.append(back, front);
    const dt = Math.min(3, last ? (now - last) / 16.667 : 1);
    last = now;
    step(dt);
    draw();
    if (busy()) raf = requestAnimationFrame(frame);
    else { last = 0; idleTimer = setTimeout(ensureRunning, 400); }
  };
  let idleTimer: ReturnType<typeof setTimeout> | undefined;
  function ensureRunning() {
    if (stopped || raf || document.hidden) return;
    clearTimeout(idleTimer);
    raf = requestAnimationFrame(frame);
  }
  const onVis = () => { if (!document.hidden) { last = 0; ensureRunning(); } };
  document.addEventListener('visibilitychange', onVis);
  // Reduced motion: no falling flakes, but the drift follows the page as it scrolls.
  const onScroll = () => ensureRunning();
  addEventListener('scroll', onScroll, { passive: true, capture: true });
  ensureRunning();

  return {
    addLedge: (el, opts) => { const off = addLedge(el, opts); ensureRunning(); return off; },
    stop() {
      stopped = true;
      cancelAnimationFrame(raf); clearTimeout(idleTimer);
      removeEventListener('resize', resize);
      removeEventListener('pointerdown', onDown, { capture: true });
      removeEventListener('pointermove', onMove, { capture: true });
      removeEventListener('pointerup', onUp, { capture: true });
      removeEventListener('pointercancel', onUp, { capture: true });
      removeEventListener('touchstart', onTouch, { capture: true });
      removeEventListener('click', onClick, { capture: true });
      removeEventListener('scroll', onScroll, { capture: true });
      document.removeEventListener('visibilitychange', onVis);
      document.documentElement.style.cursor = '';
      back.remove(); front.remove();
      celebrated = new WeakSet();
    },
  };
}
