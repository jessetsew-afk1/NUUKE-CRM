/**
 * One sample, start to finish. Not taken yet: the alarm screen and "hold, I've got it".
 * Taken: the brief (what we promised, their pain, their link, their answers), the Claude prompt
 * written from all of it, the upload, and "hold to send". Sent: 10 minutes to undo, then the
 * engine replies from the same inbox; after that, who opened it and what happened next.
 */
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { countdown, reloadWidgets } from '@/app/widgets';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { AnimatePresence, motion } from 'framer-motion';
import clsx from 'clsx';
import { ArrowLeft, Bell, Check, ChevronDown, Copy, ExternalLink, FileText, Link2, Mail, Paperclip, Pencil, Play, Plus, Send, Trash2, Undo2 } from 'lucide-react';
import { useAuth } from '@/app/auth';
import { usePeople } from '@/data/common';
import { ago, dateTime, firstName } from '@/lib/format';
import { copyText } from '@/lib/clipboard';
import { useToast } from '@/ui/toast';
import { Button, Skeleton, Textarea } from '@/ui/kit';
import { HoldButton, Initial, SectionTitle, Tag } from '@/m/ui';
import type { Clip } from '@/data/clips';
import {
  DEPT, OFFER, OPEN, clockColor, clockOf, deptOf, hm, hms, offerOf, priorityOf, shareLink, useFileUrls, useSample, useSampleActions, useTick, who,
  type Offer, type Sample,
} from './data';
import { LOOKS, buildPrompt, claudeLink, defaultLook, useRules, type Look } from './prompt';

const NOTE_CHIPS: Record<Offer, string[]> = {
  free_clips: ['Captions in their brand colour', 'A hook in the first 2 seconds', 'Cut from their own video', 'Ready to post as Reels'],
  free_cover: ['Matches the bestsellers in their genre', 'Reads at thumbnail size', 'Their title and name', 'Kindle size'],
  free_prototype: ['Their real brand and prices', 'Welcome, home and result screens', 'Light and dark', 'Tap-through on a phone'],
  free_read: ['Quotes from their pages', '3 strengths, 3 fixes', 'A line edit of page one', 'Comparable bestsellers'],
};
const ACCEPT: Record<Offer, string> = {
  free_clips: 'video/*', free_cover: 'image/*', free_prototype: 'image/*,.html,.pdf', free_read: '.pdf,.doc,.docx,image/*',
};
const SLOTS: Record<Offer, number> = { free_clips: 3, free_cover: 1, free_prototype: 3, free_read: 1 };

export default function MakePage() {
  const { id } = useParams();
  const leadId = Number(id);
  const q = useSample(Number.isFinite(leadId) ? leadId : null);
  const now = useTick();
  const [peek, setPeek] = useState(false);
  if (q.isLoading) return <div className="grid gap-2 pt-2"><Skeleton className="h-12 w-12 rounded-full" /><Skeleton className="h-28 rounded-[24px]" /><Skeleton className="h-48 rounded-[26px]" /></div>;
  if (!q.data) return <Gone />;
  const { sample: s } = q.data;
  const open = OPEN.includes(s.stage);
  if (open && !s.taken_by && !s.send_after && !peek) return <Alarm s={s} now={now} onPeek={() => setPeek(true)} />;
  if (open && s.send_after) return <Sent s={s} now={now} detail={q.data} />;
  if (!open) return <After detail={q.data} />;
  return <Brief detail={q.data} now={now} />;
}

function Gone() {
  return (
    <div className="glass mx-auto mt-10 max-w-md rounded-[28px] p-8 text-center">
      <div className="m-display text-[24px]">Sample not found</div>
      <p className="text-2 mt-2 text-[14px]">It may have been removed, or you don't have access to it.</p>
      <Link to="/samples" className="mt-5 inline-flex h-11 items-center rounded-full bg-[var(--btn)] px-5 font-extrabold text-[color:var(--btn-text)]">Back to samples</Link>
    </div>
  );
}

function Back({ right }: { right?: ReactNode }) {
  const navigate = useNavigate();
  return (
    <div className="flex items-center gap-2.5">
      <button type="button" aria-label="Back to samples" onClick={() => (window.history.length > 1 ? navigate(-1) : navigate('/samples'))}
        className="m-press grid size-11 place-items-center rounded-full bg-[var(--fill)]"><ArrowLeft className="size-[18px]" strokeWidth={2.4} /></button>
      <span className="flex-1" />{right}
    </div>
  );
}

function ClockPill({ s, now }: { s: Sample; now: number }) {
  const c = clockOf(s, now);
  const late = c.left < 0;
  const color = clockColor(c.left, c.total);
  return (
    <span className="tabular flex h-9 items-center gap-2 rounded-full px-3.5 text-[14px] font-extrabold"
      style={{ background: late ? '#ff453a' : `color-mix(in srgb, ${color} 18%, transparent)`, color: late ? '#fff' : color }}>
      <span className="size-2 rounded-full bg-current" />{late ? `${hm(c.left)} late` : `${hms(c.left)} left`}
    </span>
  );
}

/* ------------------------------------------------------------------ not taken yet */
function Alarm({ s, now, onPeek }: { s: Sample; now: number; onPeek: () => void }) {
  const act = useSampleActions();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const c = clockOf(s, now);
  const late = c.left < 0;
  const p1 = priorityOf(s) === 1;
  const first = firstName(s.name) || s.email.split('@')[0];
  return (
    <section className="-mx-4 -mt-2 flex min-h-[calc(100dvh-180px)] flex-col items-center px-6 pb-6 text-center sm:mx-0 sm:rounded-[34px]"
      style={{ background: 'radial-gradient(120% 55% at 50% 0%, #4a1410 0%, transparent 62%)' }}>
      <div className="mt-10 flex h-[34px] items-center gap-2 rounded-full bg-bad/20 px-3.5 text-[13px] font-extrabold text-[#ff8a82]">
        <Bell className="size-[15px]" strokeWidth={2.4} />{`New sample · Priority ${p1 ? 1 : 2}`}
      </div>
      <div className="m-display tabular mt-5 text-[64px] text-white sm:text-[76px]">{late ? hm(c.left) : hms(c.left)}</div>
      <div className="mt-1.5 text-[14px] font-bold text-[#ff8a82]">{late ? 'late · send it as soon as you can' : `left to send it · promised in ${p1 ? 6 : 24} hours`}</div>
      <h1 className="m-display mt-6 text-[30px] tracking-[-0.035em]">{`${first} said yes`}</h1>
      <p className="text-2 mt-1 text-[16px]">{`${OFFER[offerOf(s)].what}${s.business ? ` for ${s.business}` : ''}`}</p>
      {s.last_reply && (
        <div className="m-rise mt-5 w-full max-w-lg rounded-[20px] rounded-bl-md bg-[var(--fill)] px-4 py-3.5 text-left">
          <div className="text-2 text-[12px] font-extrabold">{`${first} → ${s.inbox || 'our inbox'}${s.last_reply_at ? ` · ${ago(s.last_reply_at)}` : ''}`}</div>
          <div className="mt-1 line-clamp-5 text-[15px] leading-snug">{`“${s.last_reply.trim()}”`}</div>
        </div>
      )}
      <div className="flex-1" />
      <HoldButton tone="white" className="mt-8 w-full max-w-lg" busy={busy}
        onDone={() => { setBusy(true); act.take(s.id).then(() => { reloadWidgets(); toast({ title: "It's yours", body: 'The team can see you have it.', tone: 'success' }); }, (e: Error) => toast({ title: e.message, tone: 'danger' })).finally(() => setBusy(false)); }}
        hint="Holding tells the team you're on it. Reminders only come to you from now on.">
        Hold · I've got it
      </HoldButton>
      <button type="button" onClick={onPeek} className="text-3 mt-3 text-[13px] font-bold underline-offset-4 hover:underline">Just look at the brief</button>
    </section>
  );
}

/* ------------------------------------------------------------------------ the brief */
function Brief({ detail, now }: { detail: NonNullable<ReturnType<typeof useSample>['data']>; now: number }) {
  const { sample: s, clips, chat, thread, source } = detail;
  const { profile } = useAuth();
  const people = usePeople();
  const act = useSampleActions();
  const toast = useToast();
  const offer = offerOf(s);
  const owner = people.data?.find((p) => p.id === s.taken_by);
  const mine = s.taken_by === profile?.id;
  const link = s.source_link || source?.hook_url || source?.website || '';
  const [note, setNote] = useState(s.maker_note);
  const [picked, setPicked] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const live = clips.filter((c) => c.status !== 'rejected');
  const fullNote = [picked.join(', '), note.trim()].filter(Boolean).join('. ');
  // Their countdown on the Lock Screen while it's mine (iPhone app only).
  useEffect(() => {
    if (mine && s.due_at) countdown.start({ id: s.id, who: who(s), what: OFFER[offer].what, dueAt: s.due_at, startedAt: s.yes_at ?? s.stage_at });
  }, [mine, s, offer]);

  return (
    <div className="pb-6">
      <Back right={<ClockPill s={s} now={now} />} />
      <div className="mt-4 flex items-center gap-3">
        <Initial name={s.name || s.email} size={56} />
        <div className="min-w-0">
          <div className="m-display truncate text-[26px] tracking-[-0.03em]">{s.name || s.email}</div>
          <div className="text-2 truncate text-[14px]">{[s.business, source?.country, DEPT[deptOf(s)].label].filter(Boolean).join(' · ')}</div>
        </div>
      </div>
      {!mine && (
        <div className="mt-3 flex items-center gap-3 rounded-[18px] bg-[var(--fill)] px-4 py-3 text-[14px]">
          <span className="flex-1 font-semibold">{owner ? `${firstName(owner.full_name)} has this one.` : 'Nobody has taken this yet.'}</span>
          {!owner && <Button size="sm" variant="primary" onClick={() => act.take(s.id).catch((e: Error) => toast({ title: e.message, tone: 'danger' }))}>Take it</Button>}
        </div>
      )}

      <div className="mt-4 grid grid-cols-2 gap-1.5">
        <div className="m-rise rounded-[20px] bg-white p-3.5 text-[#0b0b10]">
          <div className="text-[12px] font-extrabold text-[#6e6e76]">We promised</div>
          <div className="mt-1 font-extrabold leading-snug">{OFFER[offer].what}</div>
          <Tag bg={priorityOf(s) === 1 ? '#ff453a' : '#ececf0'} ink={priorityOf(s) === 1 ? '#fff' : '#45454d'} className="mt-2">{priorityOf(s) === 1 ? 'P1 · 6 hours' : 'P2 · 24 hours'}</Tag>
        </div>
        <EditCard label="Their pain" value={s.pain} placeholder="What hurts today? e.g. listings sit 60+ days" onSave={(v) => act.brief(s.id, { pain: v })} />
      </div>
      <EditCard className="mt-1.5" label="Make it from" value={link} placeholder="Paste their video, book page or site" icon={<Link2 className="size-4" />}
        onSave={(v) => act.brief(s.id, { source_link: v })} href={link || undefined} />
      <EditCard className="mt-1.5" label="They answered" value={s.answers} placeholder="Their answers to our questions (audience, tone, colours…)" multiline
        onSave={(v) => act.brief(s.id, { answers: v })} />
      {source?.hook_text && (
        <div className="glass mt-1.5 rounded-[20px] p-3.5">
          <div className="text-2 text-[12px] font-extrabold">Why we emailed them</div>
          <div className="mt-1 text-[14px] leading-snug">{source.hook_text}</div>
        </div>
      )}

      <PromptCard s={{ ...s, source_link: link }} />

      <SectionTitle right={`${live.length} of ${SLOTS[offer]}`}>{offer === 'free_clips' ? 'Your clips' : 'Your files'}</SectionTitle>
      <Files s={s} clips={live} />

      <SectionTitle>What did you make? <span className="text-2 font-semibold">This goes in the email.</span></SectionTitle>
      <div className="flex flex-wrap gap-1.5">
        {NOTE_CHIPS[offer].map((t) => {
          const on = picked.includes(t);
          return (
            <button key={t} type="button" aria-pressed={on} onClick={() => setPicked((p) => (on ? p.filter((x) => x !== t) : [...p, t]))}
              className={clsx('m-press h-[38px] rounded-full px-3.5 text-[14px] font-bold', on ? 'bg-iris text-white' : 'bg-[var(--fill)]')}>{t}</button>
          );
        })}
      </div>
      <Textarea className="mt-2.5" rows={3} value={note} onChange={(e) => setNote(e.target.value)}
        placeholder="Anything else they should know, in a sentence. e.g. “I led each clip with the kitchen, since that's what buyers save.”" />

      <div className="sticky bottom-[calc(env(safe-area-inset-bottom)+82px)] z-10 -mx-4 mt-5 bg-gradient-to-t from-[var(--canvas)] from-60% to-transparent px-4 pb-2.5 pt-8 lg:bottom-0">
        <HoldButton tone={live.length ? 'white' : 'ink'} disabled={!live.length} busy={busy}
          onDone={() => {
            setBusy(true);
            act.finish(s.id, fullNote)
              .then(() => {
                reloadWidgets();
                if (s.due_at) countdown.sending(s.id, s.due_at);
                toast({ title: `Sending to ${firstName(s.name) || 'them'} in 10 minutes`, body: `From ${s.inbox || 'the same inbox'}, in the same thread.`, tone: 'success', action: { label: 'Undo', onClick: () => void act.undo(s.id) } });
              }, (e: Error) => toast({ title: e.message, tone: 'danger' }))
              .finally(() => setBusy(false));
          }}
          hint={live.length ? 'You get 10 minutes to undo.' : 'Upload the sample first.'}>
          {live.length ? `Hold to send to ${firstName(s.name) || 'them'}` : 'Upload, then hold to send'}
        </HoldButton>
      </div>

      <Timeline chat={chat} />
      <Thread thread={thread} />
      <Notes s={s} />
      <div className="mt-6 text-center">
        <button type="button" className="text-3 text-[13px] font-bold hover:text-bad"
          onClick={() => { if (window.confirm('Mark this prospect as lost? The card leaves the queue.')) void act.lost(s.id); }}>Mark as lost</button>
      </div>
    </div>
  );
}

function EditCard({ label, value, placeholder, onSave, multiline, icon, href, className }:
  { label: string; value: string; placeholder: string; onSave: (v: string) => Promise<unknown>; multiline?: boolean; icon?: ReactNode; href?: string; className?: string }) {
  const [edit, setEdit] = useState(false);
  const [v, setV] = useState(value);
  const toast = useToast();
  const save = () => { setEdit(false); if (v.trim() !== value.trim()) onSave(v.trim()).catch((e: Error) => toast({ title: e.message, tone: 'danger' })); };
  return (
    <div className={clsx('m-rise glass rounded-[20px] p-3.5', className)}>
      <div className="flex items-center gap-2">
        <span className="text-2 flex-1 text-[12px] font-extrabold">{label}</span>
        {!edit && <button type="button" aria-label={`Edit ${label.toLowerCase()}`} onClick={() => { setV(value); setEdit(true); }} className="text-3 -m-1 p-1 hover:text-[color:var(--text)]"><Pencil className="size-3.5" /></button>}
      </div>
      {edit ? (
        multiline
          ? <textarea autoFocus className="field mt-1.5 min-h-[88px]" value={v} onChange={(e) => setV(e.target.value)} onBlur={save} placeholder={placeholder} />
          : <input autoFocus className="field mt-1.5" value={v} onChange={(e) => setV(e.target.value)} onBlur={save} onKeyDown={(e) => e.key === 'Enter' && save()} placeholder={placeholder} />
      ) : value ? (
        href ? (
          <a href={href} target="_blank" rel="noreferrer" className="mt-1 flex items-center gap-2 font-bold leading-snug">
            {icon}<span className="min-w-0 flex-1 truncate">{value.replace(/^https?:\/\//, '')}</span><ExternalLink className="text-3 size-4" />
          </a>
        ) : <div className="mt-1 whitespace-pre-wrap font-semibold leading-snug">{value}</div>
      ) : (
        <button type="button" onClick={() => { setV(''); setEdit(true); }} className="text-3 mt-1 text-left text-[14px] font-semibold">{placeholder}</button>
      )}
    </div>
  );
}

function PromptCard({ s }: { s: Sample }) {
  const rules = useRules();
  const toast = useToast();
  const [look, setLook] = useState<Look>(defaultLook(s));
  const [more, setMore] = useState(false);
  const [copied, setCopied] = useState(false);
  const prompt = useMemo(() => (rules.data ? buildPrompt(s, rules.data, look) : ''), [rules.data, s, look]);
  const clips = offerOf(s) === 'free_clips';
  const copy = async () => {
    await copyText(prompt);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1800);
    toast({ title: 'Prompt copied', body: 'Paste it into Claude with their video or files.', tone: 'success' });
  };
  return (
    <div className="m-rise mt-3.5 rounded-[26px] border border-[#3a2f80] p-4 text-white" style={{ background: 'linear-gradient(150deg, #2a1f66, #12102a)' }}>
      <div className="flex items-center gap-2.5">
        <span className="size-[34px] flex-none rounded-full" style={{ background: 'radial-gradient(circle at 35% 30%, #b8a6ff, #7c5cff 60%, #3d24b3)' }} />
        <span className="min-w-0 flex-1">
          <span className="block font-extrabold">Your Claude prompt</span>
          <span className="block text-[12px] text-[#b8a6ff]">Written from their email, their answers and the house rules</span>
        </span>
        <Link to="/samples/rules" className="text-[12px] font-bold text-[#b8a6ff] underline-offset-4 hover:underline">Rules</Link>
      </div>
      {clips && (
        <div className="no-scrollbar -mx-1 mt-3 flex gap-1.5 overflow-x-auto px-1">
          {(Object.keys(LOOKS) as Look[]).map((k) => (
            <button key={k} type="button" aria-pressed={look === k} onClick={() => setLook(k)}
              className={clsx('m-press h-9 flex-none rounded-full px-3 text-[13px] font-bold', look === k ? 'bg-white text-[#0b0b10]' : 'bg-white/10')}>
              {`${k} · ${LOOKS[k].name}`}
            </button>
          ))}
        </div>
      )}
      <div className={clsx('mt-3 overflow-hidden whitespace-pre-wrap rounded-2xl bg-black/35 p-3 font-mono text-[12.5px] leading-relaxed text-[#d9d4ff] transition-[max-height] duration-500', more ? 'max-h-[2400px]' : 'max-h-[150px]')}>
        {rules.isLoading ? 'Writing it…' : prompt}
      </div>
      <div className="mt-2.5 flex gap-1.5">
        <button type="button" onClick={() => void copy()} disabled={!prompt}
          className={clsx('m-press flex h-[46px] flex-1 items-center justify-center gap-2 rounded-full text-[15px] font-extrabold', copied ? 'bg-mint text-[#04140d]' : 'bg-white text-[#0b0b10]')}>
          {copied ? <Check className="size-4" /> : <Copy className="size-4" />}{copied ? 'Copied' : 'Copy prompt'}
        </button>
        <a href={claudeLink(prompt)} target="_blank" rel="noreferrer" onClick={() => void copyText(prompt)}
          className="m-press flex h-[46px] items-center rounded-full bg-white/12 px-[18px] text-[15px] font-extrabold">Open Claude</a>
      </div>
      <button type="button" onClick={() => setMore((m) => !m)} className="mt-1.5 flex h-8 w-full items-center justify-center gap-1 text-[13px] font-bold text-[#b8a6ff]">
        {more ? 'Show less' : 'Show the whole prompt'}<ChevronDown className={clsx('size-3.5 transition-transform', more && 'rotate-180')} />
      </button>
    </div>
  );
}

/* ------------------------------------------------------------------------ uploads */
function Files({ s, clips }: { s: Sample; clips: Clip[] }) {
  const act = useSampleActions();
  const toast = useToast();
  const input = useRef<HTMLInputElement>(null);
  const [up, setUp] = useState<{ name: string; p: number }[]>([]);
  const offer = offerOf(s);
  const urls = useFileUrls(clips.map((c) => c.storage_path));
  const slots = Math.max(SLOTS[offer], clips.length + up.length);
  const add = async (files: FileList | null) => {
    if (!files?.length) return;
    const list = [...files];
    setUp(list.map((f) => ({ name: f.name, p: 0 })));
    for (const [i, f] of list.entries()) {
      try {
        await act.upload(s.id, f, (p) => setUp((u) => u.map((x, j) => (j === i ? { ...x, p } : x))));
      } catch (e) { toast({ title: (e as Error).message, tone: 'danger' }); }
    }
    setUp([]);
    if (input.current) input.current.value = '';
  };
  return (
    <div>
      <div className={clsx('grid gap-1.5', offer === 'free_cover' || offer === 'free_read' ? 'grid-cols-2 sm:grid-cols-3' : 'grid-cols-3')}>
        {Array.from({ length: slots }, (_, i) => {
          const c = clips[i];
          const u = !c ? up[i - clips.length] : undefined;
          return (
            <div key={c?.id ?? `slot-${i}`} className={clsx('relative grid place-items-center overflow-hidden rounded-[18px]',
              offer === 'free_cover' ? 'aspect-[10/16]' : offer === 'free_read' ? 'aspect-[3/4]' : 'aspect-[9/16]',
              c ? 'bg-[#1c1c21]' : 'border-[1.5px] border-dashed border-[var(--fill-2)] bg-[var(--glass-weak)]')}>
              {c ? <Preview c={c} url={urls.data?.get(c.storage_path)} /> : (
                <button type="button" onClick={() => input.current?.click()} className="text-3 flex size-full flex-col items-center justify-center gap-1 text-[12px] font-extrabold">
                  <Plus className="size-5" />{u ? u.name : offer === 'free_clips' ? `Clip ${i + 1}` : 'Add'}
                </button>
              )}
              {u && <span className="absolute inset-x-2 bottom-2 h-[5px] overflow-hidden rounded bg-black/40"><span className="block h-full bg-white transition-[width]" style={{ width: `${u.p * 100}%` }} /></span>}
              {c && (
                <>
                  <span className="pointer-events-none absolute right-2 top-2 grid size-[22px] place-items-center rounded-full bg-mint"><Check className="size-3 text-[#04140d]" strokeWidth={3.6} /></span>
                  <button type="button" aria-label={`Remove ${c.file_name}`} onClick={() => { if (window.confirm(`Remove ${c.file_name}?`)) void act.removeFile(c); }}
                    className="absolute left-2 top-2 grid size-7 place-items-center rounded-full bg-black/55 text-white"><Trash2 className="size-3.5" /></button>
                </>
              )}
            </div>
          );
        })}
      </div>
      <input ref={input} type="file" multiple accept={ACCEPT[offer]} className="hidden" onChange={(e) => void add(e.target.files)} />
      <button type="button" onClick={() => input.current?.click()} className="m-press mt-2.5 flex h-12 w-full items-center justify-center gap-2 rounded-full bg-[var(--fill)] text-[15px] font-extrabold">
        <Paperclip className="size-4" />Add from Photos or Files
      </button>
      <p className="text-3 mt-1.5 text-center text-[12px] font-semibold">{offer === 'free_clips' ? 'MP4, up to 50 MB each. Videos go as a link, never attached.' : 'Images and PDFs are attached to the email and shown on their page.'}</p>
    </div>
  );
}

function Preview({ c, url }: { c: Clip; url?: string }) {
  const [play, setPlay] = useState(false);
  if (/\.(mp4|mov|m4v|webm)$/i.test(c.file_name)) {
    return url ? (
      <button type="button" className="relative size-full" onClick={() => setPlay(true)} aria-label={`Play ${c.file_name}`}>
        <video src={url} className="size-full object-cover" muted playsInline preload="metadata" controls={play} autoPlay={play} />
        {!play && <span className="absolute inset-0 grid place-items-center"><span className="grid size-10 place-items-center rounded-full bg-black/50"><Play className="size-4 fill-white text-white" /></span></span>}
      </button>
    ) : <Skeleton className="size-full" />;
  }
  if (/\.(png|jpe?g|webp|gif|avif)$/i.test(c.file_name)) return url ? <img src={url} alt={c.file_name} className="size-full object-cover" /> : <Skeleton className="size-full" />;
  return <a href={url} target="_blank" rel="noreferrer" className="flex flex-col items-center gap-1 p-2 text-center text-[12px] font-bold"><FileText className="size-6" />{c.file_name}</a>;
}

/* ------------------------------------------------------------------------- sent */
function Sent({ s, now, detail }: { s: Sample; now: number; detail: NonNullable<ReturnType<typeof useSample>['data']> }) {
  const act = useSampleActions();
  const toast = useToast();
  const left = (Date.parse(s.send_after!) - now) / 1000;
  const first = firstName(s.name) || 'them';
  return (
    <div className="pb-6">
      <Back />
      <p className="mt-6 px-1 font-extrabold text-[#b8a6ff]">{`Done · ${dateTime(s.updated_at)}`}</p>
      <h1 className="m-display mt-2 px-1 text-[52px] leading-[0.95] sm:text-[58px]">{`Sent to ${first}.`}</h1>
      <p className="text-2 mt-2.5 px-1 text-[15px] leading-relaxed">
        {left > 0 ? <>The reply goes from <b className="text-[color:var(--text)]">{s.inbox || 'the same inbox'}</b>, in the same thread, in {hms(left)}.</> : 'Handing it to the engine now…'}
      </p>
      {left > 0 && (
        <button type="button" className="m-press ml-1 mt-3 flex h-[38px] items-center gap-1.5 rounded-full bg-[var(--fill)] px-4 text-[14px] font-extrabold"
          onClick={() => act.undo(s.id).then(() => toast({ title: 'Send undone. Fix it, then hold to send again.', tone: 'info' }), (e: Error) => toast({ title: e.message, tone: 'danger' }))}>
          <Undo2 className="size-4" />Undo
        </button>
      )}
      <div className="m-rise mt-5 rounded-[24px] bg-white p-4 text-[14px] leading-relaxed text-[#0b0b10]">
        <div className="text-[12px] font-extrabold text-[#6e6e76]">What the reply carries</div>
        <p className="mt-2">{s.maker_note ? `“${s.maker_note}”` : 'No note: the reply describes the sample from the brief.'}</p>
        <div className="mt-2.5 grid h-10 place-items-center rounded-xl bg-[#0b0b10] font-extrabold text-white">
          {offerOf(s) === 'free_clips' ? `Watch your ${detail.clips.length} clip${detail.clips.length === 1 ? '' : 's'}` : 'See your sample'}
        </div>
        <p className="mt-2.5 text-[#45454d]">Then it asks for a time in their own time zone. When they pick one, admins see it and give it to a closer.</p>
      </div>
      <Timeline chat={detail.chat} />
    </div>
  );
}

/* ----------------------------------------------------------------- after sending */
function After({ detail }: { detail: NonNullable<ReturnType<typeof useSample>['data']> }) {
  const { sample: s, chat, thread } = detail;
  useEffect(() => { countdown.end(s.id); }, [s.id]);
  const link = shareLink(s);
  const urls = useFileUrls(detail.clips.map((c) => c.storage_path));
  const steps = [
    { t: 'Sent', on: !!s.sent_at, at: s.sent_at },
    { t: s.views ? `Opened ${s.views} time${s.views === 1 ? '' : 's'}` : 'Not opened yet', on: s.views > 0, at: s.last_viewed_at },
    { t: 'Asked for a meeting', on: ['meeting_requested', 'booked', 'won'].includes(s.stage), at: s.stage === 'meeting_requested' ? s.stage_at : null },
    { t: 'Meeting booked', on: ['booked', 'won'].includes(s.stage), at: s.meeting_time },
  ];
  return (
    <div className="pb-6">
      <Back />
      <div className="mt-4 flex items-center gap-3">
        <Initial name={s.name || s.email} size={56} />
        <div className="min-w-0">
          <div className="m-display truncate text-[26px] tracking-[-0.03em]">{who(s)}</div>
          <div className="text-2 text-[14px]">{`${OFFER[offerOf(s)].label} · ${s.stage === 'lost' ? 'Lost' : s.stage === 'won' ? 'Won' : 'Sent'}`}</div>
        </div>
      </div>
      <div className="glass mt-4 rounded-[24px] p-4">
        {steps.map((x, i) => (
          <div key={x.t} className="flex gap-3">
            <div className="flex w-6 flex-none flex-col items-center">
              <span className={clsx('size-6 rounded-full', x.on ? 'bg-mint' : 'border-2 border-[var(--fill-2)]')} />
              {i < steps.length - 1 && <span className="min-h-4 w-[3px] flex-1 bg-[var(--fill)]" />}
            </div>
            <div className="pb-3"><div className={clsx('font-extrabold', !x.on && 'text-3')}>{x.t}</div>{x.at && x.on && <div className="text-3 text-[12px]">{dateTime(x.at)}</div>}</div>
          </div>
        ))}
      </div>
      {link && <a href={link} target="_blank" rel="noreferrer" className="m-press glass mt-2 flex items-center gap-2 rounded-[20px] p-3.5 font-bold"><Link2 className="size-4" /><span className="flex-1 truncate">{link.replace('https://', '')}</span><ExternalLink className="text-3 size-4" /></a>}
      {detail.clips.length > 0 && (
        <div className="mt-2 grid grid-cols-3 gap-1.5">
          {detail.clips.map((c) => <div key={c.id} className="aspect-[9/16] overflow-hidden rounded-[18px] bg-[#1c1c21]"><Preview c={c} url={urls.data?.get(c.storage_path)} /></div>)}
        </div>
      )}
      <Timeline chat={chat} />
      <Thread thread={thread} />
      <Notes s={s} />
    </div>
  );
}

/* ------------------------------------------------------------- timeline, thread, notes */
function Timeline({ chat }: { chat: NonNullable<ReturnType<typeof useSample>['data']>['chat'] }) {
  const events = chat.filter((c) => c.kind === 'event').slice(-8);
  if (!events.length) return null;
  return (
    <>
      <SectionTitle>What happened</SectionTitle>
      <div className="glass rounded-[22px] px-4 py-3">
        {events.map((e) => (
          <div key={e.id} className="flex items-baseline gap-3 py-1.5 text-[14px]">
            <span className="size-2 flex-none translate-y-[-1px] rounded-full bg-iris" />
            <span className="min-w-0 flex-1 font-semibold">{e.body}</span>
            <span className="text-3 flex-none text-[12px]">{ago(e.created_at)}</span>
          </div>
        ))}
      </div>
    </>
  );
}

function Thread({ thread }: { thread: NonNullable<ReturnType<typeof useSample>['data']>['thread'] }) {
  const [open, setOpen] = useState(false);
  const mail = thread.filter((m) => !m.ext_id.startsWith('draft:'));
  if (!mail.length) return null;
  return (
    <>
      <SectionTitle right={`${mail.length} email${mail.length === 1 ? '' : 's'}`}>The email thread</SectionTitle>
      <div className="grid gap-1.5">
        {(open ? mail : mail.slice(-2)).map((m) => (
          <div key={m.id} className={clsx('rounded-[20px] px-4 py-3 text-[14px]', m.direction === 'in' ? 'rounded-bl-md bg-[var(--fill)]' : 'ml-6 rounded-br-md bg-iris/15')}>
            <div className="text-2 flex items-center gap-1.5 text-[12px] font-extrabold"><Mail className="size-3.5" />{`${m.direction === 'in' ? m.counterpart : m.inbox} · ${dateTime(m.at)}`}</div>
            {m.subject && <div className="mt-1 font-bold">{m.subject}</div>}
            {m.body && <div className="mt-1 line-clamp-[12] whitespace-pre-wrap leading-snug">{m.body}</div>}
          </div>
        ))}
      </div>
      {mail.length > 2 && <button type="button" onClick={() => setOpen((o) => !o)} className="text-2 mt-2 w-full text-center text-[13px] font-bold">{open ? 'Show less' : `Show all ${mail.length}`}</button>}
    </>
  );
}

function Notes({ s }: { s: Sample }) {
  const q = useSample(s.id);
  const people = usePeople();
  const act = useSampleActions();
  const toast = useToast();
  const [text, setText] = useState('');
  const lines = (q.data?.chat ?? []).filter((c) => c.kind === 'message' || c.kind === 'ask');
  const name = (id: string | null) => firstName(people.data?.find((p) => p.id === id)?.full_name) || 'Someone';
  return (
    <>
      <SectionTitle>Team notes</SectionTitle>
      <div className="grid gap-1.5">
        <AnimatePresence initial={false}>
          {lines.map((l) => (
            <motion.div key={l.id} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} className="glass rounded-[18px] px-3.5 py-2.5 text-[14px]">
              <span className="font-extrabold">{name(l.author_id)}</span><span className="text-3 text-[12px]">{` · ${ago(l.created_at)}`}</span>
              <div className="mt-0.5 whitespace-pre-wrap">{l.body}</div>
            </motion.div>
          ))}
        </AnimatePresence>
        {!lines.length && <p className="text-3 px-1 text-[13px]">Questions for the closer or the team go here.</p>}
      </div>
      <form className="mt-2 flex gap-1.5" onSubmit={(e) => {
        e.preventDefault();
        if (!text.trim()) return;
        act.note(s.id, text).then(() => setText(''), (err: Error) => toast({ title: err.message, tone: 'danger' }));
      }}>
        <input className="field flex-1 !rounded-full" value={text} onChange={(e) => setText(e.target.value)} placeholder="Add a note" />
        <button type="submit" aria-label="Add note" disabled={!text.trim()} className="m-press grid size-11 flex-none place-items-center rounded-full bg-[var(--btn)] text-[color:var(--btn-text)] disabled:opacity-40"><Send className="size-4" /></button>
      </form>
    </>
  );
}

