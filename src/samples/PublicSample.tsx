/**
 * What the prospect opens from our email: nuuke.space/s/<token>. No sign-in. Their sample to watch
 * and keep, a note from the person who emailed them, and two meeting times in their own time zone
 * (inside our office hours, 4 pm – 4 am Pakistan, and their working day). Pakistan time never shows.
 */
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { useParams } from 'react-router-dom';
import { motion } from 'framer-motion';
import clsx from 'clsx';
import { Check, Download, FileText, Play } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { Logo } from '@/shell/Logo';
import { FilePlayer, downloadLink, poster } from './Player';

interface PageData {
  name: string; business: string; department: string; offer: string; note: string; from: string; meeting_requested: boolean;
  files: { id: number; name: string; kind: 'video' | 'image' | 'pdf' | 'file'; url: string }[];
}

const TZ = (() => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || 'America/New_York'; } catch { return 'America/New_York'; } })();
const cap = (s: string) => (s ? s[0].toUpperCase() + s.slice(1) : s);

/** Times to offer: weekdays, 10 am – 4 pm their time, that fall inside 11:00–23:00 UTC, at least 3 hours away. */
export function slotsFor(tz: string, now = Date.now(), count = 10) {
  const out: Date[] = [];
  const hours = [10, 11, 13, 14, 15, 16];
  for (let d = 0; d < 14 && out.length < count; d++) {
    const day = new Date(now + d * 86400_000);
    const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', weekday: 'short' })
      .formatToParts(day).map((p) => [p.type, p.value]));
    if (parts.weekday === 'Sat' || parts.weekday === 'Sun') continue;
    for (const h of hours) {
      const guess = Date.UTC(+parts.year, +parts.month - 1, +parts.day, h, 0);
      const local = new Date(guess);
      const shown = Number(new Intl.DateTimeFormat('en-US', { timeZone: tz, hour: 'numeric', hourCycle: 'h23' }).format(local));
      let diff = shown - h;
      if (diff > 14) diff -= 24;
      if (diff < -12) diff += 24;
      const at = new Date(guess - diff * 3600_000);
      const utcH = at.getUTCHours();
      if (utcH < 11 || utcH >= 23 || +at < now + 3 * 3600_000) continue;
      out.push(at);
      if (out.length >= count) break;
    }
  }
  return out;
}
/** "Thursday · 3:00 PM", built from the parts: Intl puts no comma between the day and the time, and newer engines put a narrow space before PM. */
export const fmtSlot = (d: Date, tz: string) => {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: tz, weekday: 'long', hour: 'numeric', minute: '2-digit' }).formatToParts(d);
  const get = (t: Intl.DateTimeFormatPartTypes) => parts.find((x) => x.type === t)?.value ?? '';
  return `${get('weekday')} · ${get('hour')}:${get('minute')}${get('dayPeriod') ? ` ${get('dayPeriod')}` : ''}`;
};
const clock = (sec: number) => `${Math.floor(sec / 60)}:${String(Math.round(sec % 60)).padStart(2, '0')}`;
const zoneName = (tz: string) => new Intl.DateTimeFormat('en-US', { timeZone: tz, timeZoneName: 'short' }).formatToParts(new Date()).find((p) => p.type === 'timeZoneName')?.value ?? '';

export default function PublicSample() {
  const { token = '' } = useParams();
  const [data, setData] = useState<PageData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [play, setPlay] = useState<number | null>(null);
  const [seen, setSeen] = useState<Set<number>>(new Set());
  const [picked, setPicked] = useState<Date | null>(null);
  const [more, setMore] = useState(false);
  const [busy, setBusy] = useState(false);
  const [length, setLength] = useState<Record<number, number>>({});
  const slots = useMemo(() => slotsFor(TZ), []);
  const closePlayer = useCallback(() => setPlay(null), []);

  useEffect(() => {
    document.documentElement.classList.add('dark', 'midnight');
    supabase.functions.invoke('sample', { body: { token } }).then(({ data: d, error: e }) => {
      if (e || !d || (d as { error?: string }).error) setError('This link has expired or the sample was removed.');
      else setData(d as PageData);
    });
  }, [token]);

  const pick = async (d: Date) => {
    setBusy(true);
    const { error: e } = await supabase.functions.invoke('sample', { body: { token, pick: { starts: d.toISOString(), tz: TZ, words: `Picked ${fmtSlot(d, TZ)} on the sample page` } } });
    setBusy(false);
    if (e) { setError('We could not save that time. Reply to our email with it instead.'); return; }
    setPicked(d);
  };

  if (error) return <Shell><div className="px-5 pt-24 text-center"><div className="m-display text-[30px]">Sorry</div><p className="text-2 mt-2">{error}</p></div></Shell>;
  if (!data) return <Shell><div className="grid place-items-center pt-40"><span className="size-8 animate-spin rounded-full border-2 border-white/20 border-t-white" /></div></Shell>;

  const first = data.name || 'there';
  const sender = cap(data.from || 'the team');
  const brand = data.department === 'books' ? 'Story & House' : data.department === 'marketing' ? 'NUUKE Marketing' : 'NUUKE';
  const videos = data.files.filter((f) => f.kind === 'video');
  const title = data.offer === 'free_cover' ? 'Your free cover.'
    : data.offer === 'free_read' ? 'Your free editorial read.'
      : data.offer === 'free_prototype' ? 'Your app, in three screens.'
        : videos.length && videos.length === data.files.length ? `${videos.length} clip${videos.length === 1 ? '' : 's'}, made for you.` : 'Made for you, free.';
  const already = data.meeting_requested && !picked;
  const playing = play != null ? data.files[play] : null;
  const many = data.files.length > 1;
  // One link for every file: each downloads in turn (the signed links come back as attachments).
  const downloadAll = () => data.files.forEach((f, i) => window.setTimeout(() => {
    const a = document.createElement('a');
    a.href = downloadLink(f.url, f.name); a.download = f.name; a.rel = 'noreferrer';
    document.body.appendChild(a); a.click(); a.remove();
  }, i * 450));
  const label = (i: number) => {
    const f = data.files[i];
    return f.kind === 'video' ? `Clip ${i + 1}${length[i] ? ` · ${clock(length[i])}` : ''}` : f.kind === 'image' ? 'Preview' : 'Open';
  };

  return (
    <Shell>
      <div className="mx-auto max-w-[560px] pb-10 pt-[calc(env(safe-area-inset-top)+28px)]">
        <div className="flex items-center justify-between px-5"><Logo /></div>
        <p className="m-word mx-5 mt-8 font-extrabold text-[#b8a6ff]">{`For ${first}${data.business ? ` · ${data.business}` : ''}`}</p>
        <h1 className="m-display m-word mx-5 mt-2 text-[42px]" style={{ animationDelay: '.06s', letterSpacing: '-0.05em', lineHeight: 0.98 }}>{title}</h1>
        {data.note && (
          <div className="m-rise mx-5 mt-5 flex items-start gap-3" style={{ animationDelay: '.12s' }}>
            <span className="m-display grid size-10 flex-none place-items-center rounded-full bg-[#9fd6ff] text-[16px] text-[#0b1a2a]">{sender[0]}</span>
            <span className="rounded-[4px_20px_20px_20px] bg-[#1c1c21] px-3.5 py-3 text-[15px] leading-relaxed">
              {data.note}<span className="text-2 mt-1 block text-[13px]">{`${sender} · ${brand}`}</span>
            </span>
          </div>
        )}

        <div className="no-scrollbar mt-5 flex snap-x snap-mandatory gap-2.5 overflow-x-auto px-5 pb-1" style={{ scrollPaddingLeft: 20 }}>
          {data.files.map((f, i) => (
            <button key={f.id} type="button" onClick={() => { setPlay(i); setSeen((s) => new Set(s).add(i)); }}
              aria-label={`Open ${f.name}`}
              className={clsx('m-press m-rise relative flex-none snap-start overflow-hidden rounded-[26px] bg-[#1c1c21]',
                f.kind === 'video' ? 'aspect-[9/16] w-[210px]' : f.kind === 'image' ? 'aspect-[10/16] w-[210px]' : 'aspect-[3/4] w-[180px]')}
              style={{ animationDelay: `${0.14 + i * 0.06}s` }}>
              {f.kind === 'video' && <video src={poster(f.url)} muted playsInline preload="metadata" className="absolute inset-0 size-full object-cover"
                onLoadedMetadata={(e) => { const s = e.currentTarget.duration; if (Number.isFinite(s) && s > 0) setLength((l) => ({ ...l, [i]: s })); }} />}
              {f.kind === 'image' && <img src={f.url} alt={f.name} className="absolute inset-0 size-full object-cover" />}
              {(f.kind === 'pdf' || f.kind === 'file') && <span className="absolute inset-0 grid place-items-center"><FileText className="size-10 text-white/70" /></span>}
              <span className="absolute left-3.5 top-3.5 flex h-[26px] items-center rounded-full bg-black/45 px-2.5 text-[12px] font-extrabold">{label(i)}</span>
              {f.kind === 'video' && <span className="absolute left-1/2 top-[45%] grid size-16 -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full bg-white/90"><Play className="size-6 fill-[#0b0b10] text-[#0b0b10]" /></span>}
              {seen.has(i) && <span className="absolute right-3 top-3 grid size-[26px] place-items-center rounded-full bg-mint"><Check className="size-3.5 text-[#04140d]" strokeWidth={3.6} /></span>}
            </button>
          ))}
        </div>
        <p className="text-3 mx-5 mt-2 flex flex-wrap items-center gap-x-1 text-[13px]">
          {many ? 'Yours to keep. Post them anywhere.' : 'Yours to keep. Post it anywhere.'}
          {many ? (
            <button type="button" onClick={downloadAll} className="-my-2 inline-flex h-11 items-center gap-1 px-1 font-bold text-white"><Download className="size-3.5" />Download all</button>
          ) : data.files[0] && (
            <a href={downloadLink(data.files[0].url, data.files[0].name)} className="-my-2 inline-flex h-11 items-center gap-1 px-1 font-bold text-white"><Download className="size-3.5" />Download</a>
          )}
        </p>

        <div className="m-rise mx-4 mt-7 rounded-[30px] bg-white p-5 text-[#0b0b10]" style={{ animationDelay: '.2s' }}>
          {picked || already ? (
            <>
              <motion.div initial={{ scale: 0.5, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} className="grid size-[52px] place-items-center rounded-full bg-mint"><Check className="size-6 text-[#04140d]" strokeWidth={3.2} /></motion.div>
              <div className="m-display mt-3 text-[26px] tracking-[-0.03em]">{picked ? `${fmtSlot(picked, TZ)} it is` : 'You picked a time'}</div>
              <div className="mt-1 text-[15px] leading-relaxed text-[#6e6e76]">{`${sender} will send the Google Meet invite to your email shortly.`}</div>
              {picked && <button type="button" onClick={() => setPicked(null)} className="m-press mt-3 h-[42px] rounded-full bg-[#f2f2f5] px-4 text-[14px] font-bold">Change</button>}
            </>
          ) : (
            <>
              <div className="m-display text-[26px] tracking-[-0.03em]">{many ? 'Like them?' : 'Like it?'}</div>
              <div className="mt-1 text-[15px] text-[#6e6e76]">{`Let's talk about what's next. 20 minutes on Google Meet with ${sender}'s team.`}</div>
              <div className="mt-3.5 grid gap-1.5">
                {(more ? slots : slots.slice(0, 2)).map((d) => (
                  <button key={+d} type="button" disabled={busy} onClick={() => void pick(d)} className="m-press h-[54px] rounded-full bg-[#0b0b10] text-[16px] font-extrabold text-white disabled:opacity-50">{fmtSlot(d, TZ)}</button>
                ))}
                {!more && <button type="button" onClick={() => setMore(true)} className="m-press h-12 rounded-full bg-[#f2f2f5] text-[15px] font-bold">Another time</button>}
              </div>
              <p className="mt-3 text-center text-[12px] text-[#6e6e76]">{`Times shown in your time zone (${zoneName(TZ)}). None work? Just reply to the email.`}</p>
            </>
          )}
        </div>
        <p className="text-3 mx-5 mt-6 text-center text-[12px]">{`Made for ${data.business || first} by ${brand}`}</p>
      </div>

      <FilePlayer file={playing} onClose={closePlayer} kicker={play != null ? label(play) : undefined}
        title={playing ? (playing.kind === 'video' ? `${data.business || first}` : playing.name) : undefined} sub={`Made for you by ${brand}`} />
    </Shell>
  );
}

function Shell({ children }: { children: ReactNode }) {
  return <div className="min-h-dvh bg-black text-white">{children}</div>;
}
