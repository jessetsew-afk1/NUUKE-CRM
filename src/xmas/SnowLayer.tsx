import { useEffect, useSyncExternalStore, type RefObject } from 'react';
import { inSnowSeason, setSnowWanted, snowWanted, startSnow, type LedgeOptions, type Snow } from './snow';

/** `?snow=1` shows the snow out of season (to have a look), `?snow=0` hides it. */
const forced = (() => {
  try {
    const v = new URLSearchParams(window.location.search).get('snow');
    return v === '1' ? true : v === '0' ? false : null;
  } catch { return null; }
})();

/** Whether it's snow season at all (1 Dec – 6 Jan). */
export const snowSeason = forced ?? inSnowSeason();

let engine: Snow | null = null;
let wanted = snowWanted();
const subs = new Set<() => void>();
const emit = () => subs.forEach((f) => f());
const subscribe = (f: () => void) => { subs.add(f); return () => { subs.delete(f); }; };
const getWanted = () => wanted;
const getEngine = () => engine;

/** The person's own on / off switch (remembered on this device). */
export function useSnowSwitch() {
  const on = useSyncExternalStore(subscribe, getWanted);
  return {
    available: snowSeason,
    on,
    set(v: boolean) { wanted = v; setSnowWanted(v); emit(); },
  };
}

const isDark = () => (document.documentElement.classList.contains('dark') ? 'dark' : 'light');

/** Mount once. Snow falls behind the glass; drifts and snowballs sit above it, below sheets and dialogs. */
export function Snowfall() {
  const on = useSyncExternalStore(subscribe, getWanted);
  useEffect(() => {
    if (!snowSeason || !on) return;
    engine = startSnow({ backZ: 1, frontZ: 40, theme: isDark });
    emit();
    return () => { engine?.stop(); engine = null; emit(); };
  }, [on]);
  return null;
}

/** Lets snow settle on top of this element, so it can be rolled into snowballs. */
export function useSnowLedge(ref: RefObject<Element | null>, opts: LedgeOptions = {}) {
  const snow = useSyncExternalStore(subscribe, getEngine);
  const { radius, depth } = opts;
  useEffect(() => {
    if (!snow || !ref.current) return;
    return snow.addLedge(ref.current, { radius, depth });
  }, [snow, ref, radius, depth]);
}
