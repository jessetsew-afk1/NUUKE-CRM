/**
 * Which look the app wears. "Auto" is Midnight in the iPhone app and on phones, and the
 * classic glass CRM on a computer. Anyone can pin either one from their menu.
 */
import { useCallback, useEffect, useState } from 'react';
import { isNativeApp } from '@/app/push';

export type Look = 'auto' | 'midnight' | 'classic';
const KEY = 'nuuke-look';
const PHONE = '(max-width: 1023px)';

function read(): Look {
  try {
    const v = localStorage.getItem(KEY);
    if (v === 'midnight' || v === 'classic') return v;
  } catch { /* private mode */ }
  return 'auto';
}

const listeners = new Set<(l: Look) => void>();

export function useLook() {
  const [look, setState] = useState<Look>(read);
  const [phone, setPhone] = useState(() => window.matchMedia(PHONE).matches);
  useEffect(() => {
    const mq = window.matchMedia(PHONE);
    const on = () => setPhone(mq.matches);
    mq.addEventListener('change', on);
    listeners.add(setState);
    return () => { mq.removeEventListener('change', on); listeners.delete(setState); };
  }, []);
  const setLook = useCallback((l: Look) => {
    try { if (l === 'auto') localStorage.removeItem(KEY); else localStorage.setItem(KEY, l); } catch { /* ignore */ }
    listeners.forEach((f) => f(l));
  }, []);
  const midnight = look === 'midnight' || (look === 'auto' && (isNativeApp() || phone));
  return { look, setLook, midnight };
}

/** Puts the look on <html>: Midnight always rides on the dark theme. */
export function useApplyLook(midnight: boolean) {
  useEffect(() => {
    const html = document.documentElement;
    html.classList.toggle('midnight', midnight);
    if (midnight) html.classList.add('dark');
    else {
      let dark = window.matchMedia('(prefers-color-scheme: dark)').matches;
      try { const t = localStorage.getItem('nuuke-theme'); if (t) dark = t === 'dark'; } catch { /* ignore */ }
      html.classList.toggle('dark', dark);
    }
    const meta = document.querySelector('meta[name="theme-color"]:not([media])');
    if (midnight) meta?.setAttribute('content', '#000000');
    else meta?.setAttribute('content', html.classList.contains('dark') ? '#08080d' : '#f3f2f8');
  }, [midnight]);
}
