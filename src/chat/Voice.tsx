import { useCallback, useEffect, useRef, useState } from 'react';
import clsx from 'clsx';
import { Loader2, Pause, Play } from 'lucide-react';
import { useChatUrl, type Attachment } from './data';

const BARS = 40;
const fmt = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

/* =============================================================== recording */
export interface Recording { blob: Blob; duration: number; waveform: number[]; mime: string }

/** Hold-to-record voice notes with a live level for the pulsing ring and a waveform to keep. */
export function useRecorder() {
  const [active, setActive] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [level, setLevel] = useState(0);
  const parts = useRef<{ rec: MediaRecorder; stream: MediaStream; ctx: AudioContext | null; timer: number; chunks: Blob[]; levels: number[]; t0: number } | null>(null);

  const teardown = () => {
    const p = parts.current;
    if (!p) return;
    window.clearInterval(p.timer);
    p.stream.getTracks().forEach((t) => t.stop());
    void p.ctx?.close().catch(() => {});
    parts.current = null;
    setActive(false);
    setLevel(0);
  };
  useEffect(() => teardown, []);

  const start = useCallback(async () => {
    if (parts.current) return;
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') throw new Error('Voice notes need a newer browser.');
    const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
    const mime = ['audio/mp4', 'audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus'].find((t) => MediaRecorder.isTypeSupported?.(t)) ?? '';
    const rec = new MediaRecorder(stream, mime ? { mimeType: mime, audioBitsPerSecond: 48_000 } : undefined);
    const chunks: Blob[] = [];
    rec.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
    rec.start(250);
    const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    let ctx: AudioContext | null = null;
    let read: (() => number) | null = null;
    try {
      ctx = new AC();
      const an = ctx.createAnalyser();
      an.fftSize = 512;
      ctx.createMediaStreamSource(stream).connect(an);
      const buf = new Uint8Array(an.fftSize);
      read = () => {
        an.getByteTimeDomainData(buf);
        let sum = 0;
        for (const v of buf) sum += ((v - 128) / 128) ** 2;
        return Math.min(1, Math.sqrt(sum / buf.length) * 3.2);
      };
    } catch { /* no levels: the ring just stays still */ }
    const levels: number[] = [];
    const t0 = Date.now();
    const timer = window.setInterval(() => {
      const v = read ? read() : 0.3;
      levels.push(v);
      setLevel(v);
      setElapsed((Date.now() - t0) / 1000);
    }, 90);
    parts.current = { rec, stream, ctx, timer, chunks, levels, t0 };
    setElapsed(0);
    setActive(true);
  }, []);

  const stop = useCallback(async (): Promise<Recording | null> => {
    const p = parts.current;
    if (!p) return null;
    const done = new Promise<void>((resolve) => { p.rec.onstop = () => resolve(); });
    if (p.rec.state !== 'inactive') p.rec.stop();
    await done;
    const duration = (Date.now() - p.t0) / 1000;
    const { chunks, levels } = p;
    const type = p.rec.mimeType || 'audio/webm';
    teardown();
    if (duration < 0.6 || !chunks.length) return null;
    return { blob: new Blob(chunks, { type }), duration, waveform: squeeze(levels), mime: type };
  }, []);

  const cancel = useCallback(() => {
    const p = parts.current;
    if (p && p.rec.state !== 'inactive') p.rec.stop();
    teardown();
  }, []);

  return { active, elapsed, level, start, stop, cancel };
}

/** Levels down to 40 bars, 0–100, loudest = 100. */
function squeeze(levels: number[]) {
  if (!levels.length) return [];
  const out: number[] = [];
  const step = levels.length / BARS;
  for (let i = 0; i < BARS; i += 1) {
    const slice = levels.slice(Math.floor(i * step), Math.max(Math.floor(i * step) + 1, Math.floor((i + 1) * step)));
    out.push(slice.length ? Math.max(...slice) : 0);
  }
  const max = Math.max(...out, 0.05);
  return out.map((v) => Math.round((v / max) * 100));
}

/* ================================================================ playback */
let playing: HTMLAudioElement | null = null;
const players = new Map<number, () => void>();
const RATES = [1, 1.5, 2];

/** A voice note: play, scrub along the waveform, 1× / 1.5× / 2×. `next` plays when this one ends. */
export function VoicePlayer({ att, mine, messageId, next }: { att: Attachment; mine: boolean; messageId: number; next?: number | null }) {
  const url = useChatUrl(att.path);
  const audio = useRef<HTMLAudioElement>(null);
  const [on, setOn] = useState(false);
  const [t, setT] = useState(0);
  const [rate, setRate] = useState(1);
  const duration = att.duration || audio.current?.duration || 0;
  const bars = att.waveform?.length ? att.waveform : Array.from({ length: BARS }, (_, i) => 30 + ((i * 37) % 50));
  const progress = duration ? Math.min(1, t / duration) : 0;

  const play = useCallback(() => {
    const a = audio.current;
    if (!a) return;
    if (playing && playing !== a) playing.pause();
    playing = a;
    void a.play().catch(() => setOn(false));
  }, []);
  useEffect(() => {
    players.set(messageId, play);
    return () => { players.delete(messageId); };
  }, [messageId, play]);
  useEffect(() => { if (audio.current) audio.current.playbackRate = rate; }, [rate, on]);

  const toggle = () => (on ? audio.current?.pause() : play());
  const seek = (e: React.PointerEvent<HTMLDivElement>) => {
    const a = audio.current;
    if (!a || !duration) return;
    const r = e.currentTarget.getBoundingClientRect();
    a.currentTime = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * duration;
    setT(a.currentTime);
  };

  return (
    <div className="flex w-[min(260px,62vw)] items-center gap-2.5 py-0.5">
      {url.data && (
        <audio ref={audio} src={url.data} preload="metadata"
          onPlay={() => setOn(true)} onPause={() => setOn(false)}
          onTimeUpdate={(e) => setT(e.currentTarget.currentTime)}
          onEnded={() => { setOn(false); setT(0); if (next) players.get(next)?.(); }} />
      )}
      <button type="button" onClick={toggle} disabled={!url.data} aria-label={on ? 'Pause voice message' : 'Play voice message'}
        className={clsx('grid size-10 shrink-0 place-items-center rounded-full transition-transform active:scale-90',
          mine ? 'bg-white text-iris' : 'bg-iris text-white')}>
        {!url.data ? <Loader2 className="size-4 animate-spin" /> : on ? <Pause className="size-4" fill="currentColor" /> : <Play className="size-4 translate-x-[1px]" fill="currentColor" />}
      </button>
      <div className="min-w-0 flex-1">
        <div role="slider" aria-label="Position" aria-valuemin={0} aria-valuemax={Math.round(duration)} aria-valuenow={Math.round(t)} tabIndex={0}
          onPointerDown={seek} className="flex h-7 cursor-pointer items-center gap-[2px]">
          {bars.map((b, i) => (
            <span key={i} className="flex-1 rounded-full transition-colors"
              style={{ height: `${Math.max(12, b)}%`, background: i / bars.length < progress ? (mine ? '#fff' : '#7c5cff') : (mine ? 'rgba(255,255,255,.45)' : 'color-mix(in srgb, currentColor 30%, transparent)') }} />
          ))}
        </div>
        <div className={clsx('mt-0.5 flex items-center justify-between text-[11px] font-bold tabular-nums', mine ? 'text-white/75' : 'text-[color:var(--c-muted)]')}>
          <span>{fmt(on || t ? t : duration)}</span>
          <button type="button" onClick={() => setRate((r) => RATES[(RATES.indexOf(r) + 1) % RATES.length])}
            className={clsx('h-5 rounded-full px-1.5 text-[11px] font-extrabold', mine ? 'bg-white/20' : 'bg-[var(--c-control)]')} aria-label="Playback speed">
            {rate}×
          </button>
        </div>
      </div>
    </div>
  );
}
