/**
 * Clips: the free clips for prospects who said yes, from the yes to the call. One screen, one list:
 * each person sees what is theirs first (Ashar: what to build; Isaiah: what to review, send and chase).
 * Tap a prospect for their card: the brief, the clips, and a chat the prospect never sees.
 * Reviewing is a swipe: right = good, left = not usable, up = needs changes.
 */
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useSearchParams } from 'react-router-dom';
import { AnimatePresence, motion, useMotionValue, useTransform, type PanInfo } from 'framer-motion';
import { differenceInCalendarDays, format, parseISO } from 'date-fns';
import clsx from 'clsx';
import {
  ArrowUp, Bell, BellOff, Check, ChevronRight, CircleAlert, ExternalLink, FolderOpen, Hand, Paperclip, Play, Send, Trash2, Upload, Volume2, VolumeX, X,
} from 'lucide-react';
import { useAuth } from '@/app/auth';
import { usePeople } from '@/data/common';
import { driveLink, pkDay, podLabel, PODS, type EmailLead, type Stage } from '@/data/emailOutreach';
import {
  useClipActions, useClipBoard, useClipUrls, useLeadChat, useLeadSource, MAX_BYTES, type ChatLine, type Clip, type ClipStatus,
} from '@/data/clips';
import { Button, Empty, PageHeader, Pill, Segmented, Sheet, Skeleton, Textarea, type Tone } from '@/ui/kit';
import { useToast } from '@/ui/toast';
import { ago } from '@/lib/format';

const todayPk = () => pkDay(new Date());

/* ------------------------------------------------------------------------- what's whose */
interface Row { lead: EmailLead; clips: Clip[]; asks: ChatLine[]; nudgedAt?: string }
interface Group { key: string; title: string; hint: string; tone: string; rows: Row[]; who: 'ashar' | 'isaiah' }

function groupsOf(rows: Row[]): Group[] {
  const today = todayPk();
  const by = (f: (r: Row) => boolean) => rows.filter(f);
  const building = (r: Row) => ['yes_1', 'ready_to_build', 'building'].includes(r.lead.stage);
  const changes = (r: Row) => r.clips.some((c) => c.status === 'changes');
  const due = (r: Row) => !!r.lead.deadline && r.lead.deadline <= today;
  const soonest = (a: Row, b: Row) => (a.lead.deadline ?? '9').localeCompare(b.lead.deadline ?? '9');
  const waitingSince = (r: Row) => [r.lead.stage_at, r.nudgedAt ?? ''].sort().at(-1)!;
  return [
    { key: 'new', who: 'ashar', title: 'New yes · start these', hint: 'They said yes to the free clips. Nothing uploaded yet.', tone: '#FF453A',
      rows: by((r) => building(r) && !r.clips.length).sort(soonest) },
    { key: 'changes', who: 'ashar', title: 'Changes asked', hint: 'Isaiah left notes. Upload the new version from the card.', tone: '#FF9F0A',
      rows: by((r) => building(r) && changes(r)).sort(soonest) },
    { key: 'due', who: 'ashar', title: 'Due today or late', hint: 'Deadline is today or has passed.', tone: '#FF9F0A',
      rows: by((r) => building(r) && r.clips.length > 0 && !changes(r) && due(r)).sort(soonest) },
    { key: 'building', who: 'ashar', title: 'Building', hint: 'Clips started; more to come or waiting on review.', tone: '#8E8AA0',
      rows: by((r) => building(r) && r.clips.length > 0 && !changes(r) && !due(r)).sort(soonest) },
    { key: 'review', who: 'isaiah', title: 'Clips to review', hint: 'Swipe right if it\'s good, left if it\'s not usable, up for changes.', tone: '#7C5CFF',
      rows: by((r) => r.clips.some((c) => c.status === 'review')) },
    { key: 'asks', who: 'isaiah', title: 'Ashar needs something', hint: 'Get it from the prospect, then tap Done on the card.', tone: '#FF9F0A',
      rows: by((r) => r.asks.length > 0) },
    { key: 'send', who: 'isaiah', title: 'Ready to send', hint: 'Every clip approved. Send them from the same email thread, then Mark sent.', tone: '#30C46C',
      rows: by((r) => r.lead.stage === 'built') },
    { key: 'waiting', who: 'isaiah', title: 'Waiting on them', hint: 'Clips sent. Chase anyone quiet for 3 days and tap Nudged.', tone: '#0A84FF',
      rows: by((r) => r.lead.stage === 'delivered').sort((a, b) => waitingSince(a).localeCompare(waitingSince(b))) },
    { key: 'booked', who: 'isaiah', title: 'Calls booked', hint: 'Mark Won or Lost after the call.', tone: '#30C46C', rows: by((r) => r.lead.stage === 'booked') },
  ];
}
const quietDays = (r: Row) => differenceInCalendarDays(new Date(), new Date([r.lead.stage_at, r.nudgedAt ?? ''].sort().at(-1)!));

export default function ClipsPage() {
  const { profile } = useAuth();
  const board = useClipBoard();
  const [params, setParams] = useSearchParams();
  const meAshar = /^ashar/i.test(profile?.full_name ?? '');
  const meIsaiah = profile?.full_name === 'Isaiah Remi';
  const [view, setView] = useState<'mine' | 'all'>(meAshar || meIsaiah ? 'mine' : 'all');
  const [deck, setDeck] = useState<Clip[] | null>(null);
  const openId = Number(params.get('card')) || null;
  const setOpen = (id: number | null) => setParams((p) => { if (id) p.set('card', String(id)); else p.delete('card'); return p; }, { replace: true });

  const rows = useMemo<Row[]>(() => {
    const b = board.data;
    if (!b) return [];
    return b.leads.map((lead) => ({
      lead, clips: b.clips.filter((c) => c.email_lead_id === lead.id), asks: b.asks.filter((a) => a.email_lead_id === lead.id), nudgedAt: b.nudged.get(lead.id),
    }));
  }, [board.data]);
  const groups = groupsOf(rows);
  const mine = (g: Group) => view === 'all' || (meAshar ? g.who === 'ashar' : g.who === 'isaiah');
  const shown = groups.filter((g) => mine(g) && g.rows.length);
  const toReview = rows.flatMap((r) => r.clips.filter((c) => c.status === 'review'));
  const open = rows.find((r) => r.lead.id === openId) ?? null;
  const waitingOnMe = groups.filter((g) => (meAshar ? g.who === 'ashar' && g.key !== 'building' : g.who === 'isaiah' && g.key !== 'booked'))
    .reduce((s, g) => s + g.rows.length, 0);

  return (
    <div className="mx-auto max-w-3xl">
      <PageHeader
        eyebrow="Outreach department"
        title="Clips"
        sub={board.isLoading ? 'Loading…' : waitingOnMe ? `${waitingOnMe} waiting on you` : 'Nothing waiting on you. Nice.'}
        right={<div className="flex items-center gap-2">
          <DesktopAlerts />
          <Segmented value={view} onChange={setView} options={[{ value: 'mine', label: 'Mine' }, { value: 'all', label: 'Everything' }]} />
        </div>}
      />

      {!meAshar && toReview.length > 0 && (
        <button type="button" onClick={() => setDeck(toReview)}
          className="mb-5 flex w-full items-center gap-4 rounded-[26px] bg-[linear-gradient(135deg,#7C5CFF,#5AB8FF)] p-5 text-left text-white shadow-[0_18px_40px_-18px_rgba(124,92,255,.9)] transition hover:brightness-110">
          <span className="grid size-12 shrink-0 place-items-center rounded-2xl bg-white/20"><Play className="size-6 fill-white" /></span>
          <span className="min-w-0 flex-1">
            <span className="block text-[18px] font-extrabold">Review {toReview.length} {toReview.length === 1 ? 'clip' : 'clips'}</span>
            <span className="block text-[13px] opacity-90">Right = good · Left = not usable · Up = needs changes</span>
          </span>
          <ChevronRight className="size-6 shrink-0" />
        </button>
      )}

      {board.isLoading ? <Skeleton className="h-[420px]" /> : !shown.length ? (
        <Empty art={<Check className="size-10 text-ok" />} title="All clear" body={view === 'mine' ? 'Nothing is waiting on you. Switch to Everything to see the rest.' : 'No prospect is waiting on free clips right now.'} />
      ) : (
        <div className="space-y-6">
          {shown.map((g) => (
            <section key={g.key}>
              <div className="mb-2 flex items-baseline gap-2 px-1">
                <span className="size-2.5 shrink-0 translate-y-[-1px] rounded-full" style={{ background: g.tone }} />
                <h2 className="text-[15px] font-extrabold">{g.title}</h2>
                <span className="text-3 tabular text-[13px] font-bold">{g.rows.length}</span>
              </div>
              <p className="text-3 mb-2 px-1 text-[12.5px]">{g.hint}</p>
              <div className="glass divide-y divide-[var(--fill-2)] overflow-hidden rounded-[22px]">
                {g.rows.map((r) => <LeadRow key={r.lead.id} r={r} group={g.key} onOpen={() => setOpen(r.lead.id)} />)}
              </div>
            </section>
          ))}
        </div>
      )}

      <CardSheet row={open} onClose={() => setOpen(null)} onReview={(clips) => setDeck(clips)} meAshar={meAshar} />
      <AnimatePresence>{deck && <SwipeDeck key="deck" clips={deck} rows={rows} onClose={() => setDeck(null)} />}</AnimatePresence>
    </div>
  );
}

/* ---------------------------------------------------------------------------- list rows */
function LeadRow({ r, group, onOpen }: { r: Row; group: string; onOpen: () => void }) {
  const l = r.lead;
  const today = todayPk();
  const days = l.deadline ? differenceInCalendarDays(parseISO(l.deadline), parseISO(today)) : null;
  const review = r.clips.filter((c) => c.status === 'review').length;
  const changes = r.clips.filter((c) => c.status === 'changes').length;
  const approved = r.clips.filter((c) => c.status === 'approved').length;
  let pill: { tone: Tone; text: string } | null = null;
  if (group === 'waiting') { const q = quietDays(r); pill = { tone: q >= 3 ? 'bad' : 'neutral', text: q >= 3 ? `Quiet ${q} days · chase` : `${q}d ago` }; }
  else if (group === 'review') pill = { tone: 'iris', text: `${review} to review` };
  else if (group === 'changes') pill = { tone: 'warn', text: `${changes} to redo` };
  else if (group === 'send') pill = { tone: 'good', text: `${approved} approved` };
  else if (group === 'asks') pill = { tone: 'warn', text: 'Needs material' };
  else if (days != null) pill = { tone: days < 0 ? 'bad' : days === 0 ? 'warn' : 'neutral', text: days < 0 ? `${-days}d late` : days === 0 ? 'Due today' : `Due ${format(parseISO(l.deadline!), 'd MMM')}` };
  else if (group === 'new') pill = { tone: 'bad', text: `Said yes ${ago(l.stage_at)}` };
  return (
    <button type="button" onClick={onOpen} className="flex w-full items-center gap-3 px-4 py-3 text-left transition hover:bg-[var(--fill)]">
      <span className="grid size-10 shrink-0 place-items-center rounded-full text-[15px] font-extrabold text-white" style={{ background: PODS[l.pod]?.color ?? '#7C5CFF' }}>
        {(l.name || l.business || l.email).trim().charAt(0).toUpperCase()}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[15px] font-bold">{l.name || l.email}</span>
        <span className="text-3 block truncate text-[12.5px]">{[l.business, podLabel(l.pod), r.clips.length ? `${r.clips.length} clip${r.clips.length === 1 ? '' : 's'}` : null].filter(Boolean).join(' · ')}</span>
      </span>
      {pill && <Pill tone={pill.tone}>{pill.text}</Pill>}
      <ChevronRight className="text-3 size-4 shrink-0" />
    </button>
  );
}

/* ----------------------------------------------------------------------------- the card */
const STATUS: Record<ClipStatus, { label: string; tone: Tone }> = {
  review: { label: 'To review', tone: 'iris' }, approved: { label: 'Approved', tone: 'good' },
  rejected: { label: 'Not usable', tone: 'bad' }, changes: { label: 'Changes', tone: 'warn' },
};

function CardSheet({ row, onClose, onReview, meAshar }: { row: Row | null; onClose: () => void; onReview: (c: Clip[]) => void; meAshar: boolean }) {
  const l = row?.lead ?? null;
  const toast = useToast();
  const act = useClipActions();
  const source = useLeadSource(l?.email ?? null);
  const chat = useLeadChat(l?.id ?? null);
  const urls = useClipUrls((row?.clips ?? []).map((c) => c.storage_path));
  const [busy, setBusy] = useState<string | null>(null);
  const [uploading, setUploading] = useState<string[]>([]);
  const [replacing, setReplacing] = useState<Clip | null>(null);
  const [playing, setPlaying] = useState<Clip | null>(null);
  const file = useRef<HTMLInputElement>(null);
  useEffect(() => { setPlaying(null); setReplacing(null); }, [l?.id]);

  const run = async (key: string, f: () => Promise<unknown>, done?: string) => {
    setBusy(key);
    try { await f(); if (done) toast({ title: done, tone: 'success', duration: 2000 }); }
    catch (e) { toast({ title: 'Not saved', body: (e as Error).message, tone: 'danger' }); }
    finally { setBusy(null); }
  };
  const upload = async (files: FileList | File[]) => {
    if (!l) return;
    const list = [...files];
    const big = list.filter((f) => f.size > MAX_BYTES);
    if (big.length) toast({ title: `${big.length} file${big.length > 1 ? 's are' : ' is'} over 50 MB`, body: 'Export smaller (1080p, H.264) and try again.', tone: 'danger', duration: 9000 });
    const ok = list.filter((f) => f.size <= MAX_BYTES);
    const rep = replacing;
    setReplacing(null);
    for (const f of ok) {
      setUploading((u) => [...u, f.name]);
      try { await act.upload(l.id, f, ok.length === 1 ? rep?.id : undefined); }
      catch (e) { toast({ title: `${f.name} didn't upload`, body: (e as Error).message, tone: 'danger' }); }
      finally { setUploading((u) => u.filter((n) => n !== f.name)); }
    }
    if (ok.length) { await act.refresh(); toast({ title: `${ok.length} uploaded`, body: 'Isaiah has been told.', tone: 'success' }); }
  };

  if (!l) return <Sheet open={false} onClose={onClose}>{null}</Sheet>;
  const stage = l.stage as Stage;
  const review = row!.clips.filter((c) => c.status === 'review');
  const drive = driveLink(l.notes);
  const q = source.data;
  const building = ['yes_1', 'ready_to_build', 'building'].includes(stage);

  return (
    <Sheet open onClose={onClose} width={620} title={<span className="truncate">{l.name || l.email}</span>}>
      <div className="space-y-5">
        {/* Who and what */}
        <div>
          <div className="text-2 text-[13.5px]">{[l.business, podLabel(l.pod), l.inbox && `from ${l.inbox}`].filter(Boolean).join(' · ')}</div>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <Pill tone={building ? 'warn' : stage === 'built' ? 'good' : 'info'}>{STAGE_WORDS[stage] ?? stage}</Pill>
            <label className="fill-2 inline-flex h-8 items-center gap-2 rounded-xl px-2.5 text-[12.5px] font-semibold">
              Due
              <input type="date" value={l.deadline ?? ''} className="bg-transparent outline-none"
                onChange={(e) => run('due', () => act.deadline(l.id, e.target.value || null), 'Deadline saved')} />
            </label>
            {q?.website && <LinkChip href={q.website.startsWith('http') ? q.website : `https://${q.website}`}>Website</LinkChip>}
            {q?.hook_url && <LinkChip href={q.hook_url}>Their post</LinkChip>}
            {drive && <LinkChip href={drive} icon={<FolderOpen className="size-3.5" />}>Drive</LinkChip>}
          </div>
        </div>

        <div className="fill rounded-2xl p-4 text-[14px]">
          <div className="text-3 mb-1 text-[11px] font-bold uppercase tracking-wide">What to make</div>
          {q?.start_with ? <p className="font-semibold">{q.start_with}</p> : <p className="text-2">No brief on file. Check their reply and the thread in Outreach department.</p>}
          {q?.hook_text && <p className="text-2 mt-2 line-clamp-4">“{q.hook_text}”</p>}
          {l.last_reply && <p className="mt-2"><b>Their reply:</b> <span className="text-2">{l.last_reply}</span></p>}
        </div>

        {/* The one big thing to do next */}
        <div className="flex flex-wrap gap-2">
          {building && (
            <Button variant="iris" size="lg" icon={<Upload className="size-4" />} loading={uploading.length > 0} onClick={() => { setReplacing(null); file.current?.click(); }}>
              {uploading.length ? `Uploading ${uploading.length}…` : 'Upload clips'}
            </Button>
          )}
          {review.length > 0 && !meAshar && <Button variant="iris" size="lg" icon={<Play className="size-4" />} onClick={() => onReview(review)}>Review {review.length}</Button>}
          {stage === 'built' && <Button variant="success" size="lg" icon={<Send className="size-4" />} loading={busy === 'sent'} onClick={() => run('sent', () => act.stage(l.id, 'delivered'), 'Marked sent')}>Mark sent</Button>}
          {stage === 'delivered' && <>
            <Button variant="iris" loading={busy === 'nudge'} icon={<Hand className="size-4" />} onClick={() => run('nudge', () => act.say(l.id, 'Chased them for feedback', 'nudge'), 'Logged. The 3-day clock restarts.')}>Nudged</Button>
            <Button variant="success" loading={busy === 'booked'} onClick={() => run('booked', () => act.stage(l.id, 'booked'), 'Call booked')}>Call booked</Button>
            <Button variant="ghost" loading={busy === 'quiet'} onClick={() => run('quiet', () => act.stage(l.id, 'nurture'))}>Went quiet</Button>
          </>}
          {stage === 'booked' && <>
            <Button variant="success" loading={busy === 'won'} onClick={() => run('won', () => act.stage(l.id, 'won'), 'Won. Make their project from the Projects page.')}>Won</Button>
            <Button variant="ghost" loading={busy === 'lost'} onClick={() => run('lost', () => act.stage(l.id, 'lost'))}>Lost</Button>
          </>}
          <input ref={file} type="file" accept="video/*,image/*" multiple hidden onChange={(e) => { if (e.target.files?.length) void upload(e.target.files); e.target.value = ''; }} />
        </div>

        {/* Clips */}
        <div
          onDragOver={(e) => { if (building) e.preventDefault(); }}
          onDrop={(e) => { if (!building) return; e.preventDefault(); if (e.dataTransfer.files.length) void upload(e.dataTransfer.files); }}>
          <div className="mb-2 flex items-center justify-between">
            <div className="text-[14px] font-extrabold">Clips <span className="text-3 tabular">{row!.clips.length}</span></div>
            {building && <span className="text-3 text-[12px]">Drop videos here · 50 MB max each</span>}
          </div>
          {!row!.clips.length ? (
            <button type="button" disabled={!building} onClick={() => file.current?.click()}
              className="text-3 grid h-28 w-full place-items-center rounded-2xl border-2 border-dashed border-[var(--fill-2)] text-[13px]">
              {building ? 'No clips yet. Tap or drop videos here.' : 'No clips.'}
            </button>
          ) : (
            <div className="grid grid-cols-3 gap-2 sm:grid-cols-4">
              {row!.clips.map((c) => (
                <div key={c.id} className="group relative">
                  <button type="button" onClick={() => setPlaying(c)} className="relative block aspect-[9/16] w-full overflow-hidden rounded-xl bg-black">
                    {urls.data?.get(c.storage_path) && <video src={`${urls.data.get(c.storage_path)}#t=0.5`} preload="metadata" muted playsInline className="size-full object-cover" />}
                    <span className="absolute inset-0 grid place-items-center opacity-0 transition group-hover:opacity-100"><Play className="size-8 fill-white text-white" /></span>
                  </button>
                  <div className="mt-1 flex items-center justify-between gap-1">
                    <Pill tone={STATUS[c.status].tone}>{STATUS[c.status].label}</Pill>
                    {c.status === 'changes' && meAshar && (
                      <button type="button" className="text-iris whitespace-nowrap text-[11.5px] font-bold" onClick={() => { setReplacing(c); file.current?.click(); }}>Upload fix</button>
                    )}
                  </div>
                  {c.note && <p className="text-2 mt-0.5 line-clamp-3 text-[11.5px]">“{c.note}”</p>}
                </div>
              ))}
            </div>
          )}
          {uploading.length > 0 && <p className="text-3 mt-2 text-[12px]">Uploading: {uploading.join(', ')}</p>}
        </div>

        <Chat lead={l} lines={chat.data ?? []} loading={chat.isLoading} meAshar={meAshar} />
      </div>

      <AnimatePresence>
        {playing && urls.data?.get(playing.storage_path) && (
          <Player key="player" clip={playing} url={urls.data.get(playing.storage_path)!} onClose={() => setPlaying(null)}
            onDelete={meAshar && playing.status === 'review' ? () => run('del', async () => { await act.remove(playing); setPlaying(null); }, 'Deleted') : undefined} />
        )}
      </AnimatePresence>
    </Sheet>
  );
}
const STAGE_WORDS: Partial<Record<Stage, string>> = {
  yes_1: 'Said yes', ready_to_build: 'Answered · build it', building: 'Building', built: 'Ready to send',
  delivered: 'Sent · waiting on them', booked: 'Call booked', won: 'Won', lost: 'Lost', nurture: 'Went quiet',
};
function LinkChip({ href, children, icon }: { href: string; children: ReactNode; icon?: ReactNode }) {
  return (
    <a href={href} target="_blank" rel="noreferrer noopener" className="fill-2 inline-flex h-8 items-center gap-1 rounded-xl px-2.5 text-[12.5px] font-semibold hover:brightness-110">
      {icon ?? <ExternalLink className="size-3.5" />}{children}
    </a>
  );
}

/* --------------------------------------------------------------------- the card's chat */
function Chat({ lead, lines, loading, meAshar }: { lead: EmailLead; lines: ChatLine[]; loading: boolean; meAshar: boolean }) {
  const { profile } = useAuth();
  const people = usePeople();
  const act = useClipActions();
  const toast = useToast();
  const [text, setText] = useState('');
  const [ask, setAsk] = useState(false);
  const [busy, setBusy] = useState(false);
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => { end.current?.scrollIntoView({ block: 'nearest' }); }, [lines.length]);
  const name = (id: string | null) => people.data?.find((p) => p.id === id)?.full_name?.split(' ')[0] ?? '';
  const send = async () => {
    if (!text.trim()) return;
    setBusy(true);
    try { await act.say(lead.id, text, ask ? 'ask' : 'message'); setText(''); setAsk(false); }
    catch (e) { toast({ title: 'Not sent', body: (e as Error).message, tone: 'danger' }); }
    finally { setBusy(false); }
  };
  return (
    <div>
      <div className="mb-2 text-[14px] font-extrabold">Team chat <span className="text-3 text-[12px] font-semibold">· the prospect never sees this</span></div>
      <div className="fill max-h-[340px] space-y-2 overflow-y-auto rounded-2xl p-3">
        {loading ? <Skeleton className="h-20" /> : !lines.length ? <p className="text-3 py-4 text-center text-[13px]">Nothing yet.</p> : lines.map((m) => {
          if (m.kind === 'event' || m.kind === 'nudge') {
            return <p key={m.id} className="text-3 text-center text-[11.5px]">{m.kind === 'nudge' ? `${name(m.author_id)} chased them` : m.body} · {ago(m.created_at)}</p>;
          }
          const mine = m.author_id === profile?.id;
          return (
            <div key={m.id} className={clsx('flex', mine ? 'justify-end' : 'justify-start')}>
              <div className={clsx('max-w-[82%] rounded-2xl px-3 py-2 text-[13.5px]',
                m.kind === 'ask' ? 'bg-warn/15 ring-1 ring-warn/40' : mine ? 'bg-iris text-white' : 'bg-[var(--glass-strong)]')}>
                {!mine && <div className="mb-0.5 text-[11px] font-bold opacity-70">{name(m.author_id)}</div>}
                {m.kind === 'ask' && <div className="mb-0.5 flex items-center gap-1 text-[11px] font-extrabold text-warn"><CircleAlert className="size-3" />Needs from the prospect</div>}
                <div className="whitespace-pre-wrap">{m.body}</div>
                <div className={clsx('mt-1 flex items-center gap-2 text-[10.5px]', mine && m.kind !== 'ask' ? 'text-white/70' : 'text-3')}>
                  {ago(m.created_at)}
                  {m.kind === 'ask' && (m.resolved_at
                    ? <span className="font-bold text-ok">Done</span>
                    : <button type="button" className="font-bold text-iris" onClick={() => void act.resolve(m)}>Mark done</button>)}
                </div>
              </div>
            </div>
          );
        })}
        <div ref={end} />
      </div>
      <div className="mt-2 flex items-end gap-2">
        <Textarea rows={1} value={text} onChange={(e) => setText(e.target.value)} placeholder={ask ? 'What do you need from them? (e.g. a longer video, their logo)' : 'Message Ashar and Isaiah'}
          onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); void send(); } }} className="min-h-[44px] flex-1" />
        <Button variant="iris" loading={busy} disabled={!text.trim()} onClick={send} icon={<ArrowUp className="size-4" />} aria-label="Send" />
      </div>
      {meAshar && (
        <button type="button" onClick={() => setAsk((a) => !a)} className={clsx('mt-1.5 inline-flex items-center gap-1 text-[12px] font-bold', ask ? 'text-warn' : 'text-3')}>
          <Paperclip className="size-3.5" />{ask ? 'Asking for material: Isaiah gets it from the prospect' : 'Need material from the prospect?'}
        </button>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ play one clip */
function Player({ clip, url, onClose, onDelete }: { clip: Clip; url: string; onClose: () => void; onDelete?: () => void }) {
  return (
    <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="fixed inset-0 z-[80] grid place-items-center bg-black/90 p-4" onClick={onClose}>
      <div className="relative" onClick={(e) => e.stopPropagation()}>
        <video src={url} autoPlay controls playsInline className="max-h-[82vh] max-w-[92vw] rounded-2xl bg-black" />
        <div className="mt-3 flex items-center justify-between gap-3 text-white">
          <span className="truncate text-[13px] font-semibold">{clip.file_name}{clip.note ? ` · “${clip.note}”` : ''}</span>
          <span className="flex gap-2">
            {onDelete && <Button size="sm" variant="ghost" icon={<Trash2 className="size-3.5" />} onClick={onDelete}>Delete</Button>}
            <Button size="sm" variant="glass" icon={<X className="size-3.5" />} onClick={onClose}>Close</Button>
          </span>
        </div>
      </div>
    </motion.div>
  );
}

/* ---------------------------------------------------------------- the swipe review */
const QUICK = ['Too long', 'Cut the intro', 'Captions off', 'Wrong moment', 'Audio issue', 'Off brand'];

function SwipeDeck({ clips, rows, onClose }: { clips: Clip[]; rows: Row[]; onClose: () => void }) {
  const { profile } = useAuth();
  const act = useClipActions();
  const toast = useToast();
  const urls = useClipUrls(clips.map((c) => c.storage_path));
  const [i, setI] = useState(0);
  const [muted, setMuted] = useState(true);
  const [asking, setAsking] = useState<'changes' | 'rejected' | null>(null);
  const [note, setNote] = useState('');
  const [tally, setTally] = useState({ approved: 0, rejected: 0, changes: 0 });
  const clip = clips[i];
  const next = clips[i + 1];
  const lead = clip ? rows.find((r) => r.lead.id === clip.email_lead_id)?.lead : undefined;

  const decide = async (status: ClipStatus, n = '') => {
    if (!clip) return;
    const c = clip;
    setI((x) => x + 1); setAsking(null); setNote('');
    setTally((t) => ({ ...t, [status]: (t[status as keyof typeof t] ?? 0) + 1 }));
    try { await act.review(c, status, n, profile?.id); }
    catch (e) { toast({ title: 'Not saved', body: (e as Error).message, tone: 'danger' }); setI((x) => Math.max(0, x - 1)); }
  };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (asking) { if (e.key === 'Escape') setAsking(null); return; }
      if (e.key === 'Escape') onClose();
      else if (e.key === 'ArrowRight') void decide('approved');
      else if (e.key === 'ArrowLeft') setAsking('rejected');
      else if (e.key === 'ArrowUp') setAsking('changes');
      else if (e.key === 'm') setMuted((m) => !m);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });
  useEffect(() => () => { void act.refresh(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const done = i >= clips.length;
  return (
    <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="fixed inset-0 z-[80] flex flex-col bg-[#07060c] text-white">
      <div className="flex items-center justify-between gap-3 px-4 py-3">
        <div className="min-w-0">
          <div className="truncate text-[15px] font-extrabold">{done ? 'All reviewed' : lead?.name || lead?.email || 'Clip'}</div>
          <div className="truncate text-[12px] text-white/60">{done ? `${tally.approved} approved · ${tally.changes} changes · ${tally.rejected} not usable` : `${i + 1} of ${clips.length} · ${clip?.file_name ?? ''}`}</div>
        </div>
        <div className="flex items-center gap-2">
          {!done && <button type="button" onClick={() => setMuted((m) => !m)} className="grid size-10 place-items-center rounded-full bg-white/10" aria-label={muted ? 'Unmute' : 'Mute'}>{muted ? <VolumeX className="size-5" /> : <Volume2 className="size-5" />}</button>}
          <button type="button" onClick={onClose} className="grid size-10 place-items-center rounded-full bg-white/10" aria-label="Close"><X className="size-5" /></button>
        </div>
      </div>

      <div className="relative flex flex-1 items-center justify-center overflow-hidden px-4">
        {done ? (
          <div className="text-center">
            <Check className="mx-auto size-14 text-ok" />
            <p className="mt-3 text-[18px] font-extrabold">Done</p>
            <p className="mt-1 text-[13px] text-white/60">Ashar gets your notes. Approved clips show on the card, ready to send.</p>
            <Button className="mt-5" variant="iris" onClick={onClose}>Close</Button>
          </div>
        ) : (
          <>
            {next && urls.data?.get(next.storage_path) && <video src={urls.data.get(next.storage_path) ?? undefined} preload="auto" muted className="hidden" />}
            <AnimatePresence>
              {clip && <SwipeCard key={clip.id} url={urls.data?.get(clip.storage_path) ?? undefined} muted={muted}
                onSwipe={(dir) => (dir === 'right' ? void decide('approved') : setAsking(dir === 'left' ? 'rejected' : 'changes'))} />}
            </AnimatePresence>
          </>
        )}
      </div>

      {!done && !asking && (
        <div className="flex items-center justify-center gap-5 px-4 pb-6 pt-3">
          <RoundBtn label="Not usable" color="#FF453A" onClick={() => setAsking('rejected')}><X className="size-7" /></RoundBtn>
          <RoundBtn label="Changes" color="#FF9F0A" onClick={() => setAsking('changes')}><ArrowUp className="size-7" /></RoundBtn>
          <RoundBtn label="Good" color="#30C46C" onClick={() => void decide('approved')}><Check className="size-7" /></RoundBtn>
        </div>
      )}
      <AnimatePresence>
        {!done && asking && (
          <motion.div initial={{ y: 40, opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ y: 40, opacity: 0 }}
            className="mx-auto w-full max-w-lg rounded-t-[26px] bg-[#16141f] p-4 pb-6">
            <div className="mb-2 text-[15px] font-extrabold">{asking === 'changes' ? 'What should Ashar change?' : 'Why isn\'t it usable? (optional)'}</div>
            <div className="mb-2 flex flex-wrap gap-1.5">
              {QUICK.map((qk) => <button key={qk} type="button" onClick={() => setNote((n) => (n ? `${n}, ${qk.toLowerCase()}` : qk))} className="rounded-full bg-white/10 px-3 py-1.5 text-[12.5px] font-semibold">{qk}</button>)}
            </div>
            <textarea autoFocus rows={2} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Type a note"
              onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && (asking === 'rejected' || note.trim())) { e.preventDefault(); void decide(asking, note); } }}
              className="w-full rounded-2xl bg-white/10 p-3 text-[14px] outline-none placeholder:text-white/40" />
            <div className="mt-3 flex gap-2">
              <Button variant="ghost" className="!text-white" onClick={() => { setAsking(null); setNote(''); }}>Back</Button>
              <Button className="flex-1" variant={asking === 'changes' ? 'iris' : 'danger'} disabled={asking === 'changes' && !note.trim()} onClick={() => void decide(asking, note)}>
                {asking === 'changes' ? 'Send to Ashar' : 'Mark not usable'}
              </Button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </motion.div>
  );
}

function SwipeCard({ url, muted, onSwipe }: { url?: string; muted: boolean; onSwipe: (d: 'left' | 'right' | 'up') => void }) {
  const x = useMotionValue(0);
  const y = useMotionValue(0);
  const rotate = useTransform(x, [-260, 260], [-14, 14]);
  const good = useTransform(x, [30, 140], [0, 1]);
  const bad = useTransform(x, [-140, -30], [1, 0]);
  const up = useTransform(y, [-140, -30], [1, 0]);
  const end = (_: unknown, info: PanInfo) => {
    const { offset: o, velocity: v } = info;
    if (o.y < -110 || v.y < -700) onSwipe('up');
    else if (o.x > 110 || v.x > 700) onSwipe('right');
    else if (o.x < -110 || v.x < -700) onSwipe('left');
  };
  return (
    <motion.div drag dragSnapToOrigin dragElastic={0.9} onDragEnd={end} style={{ x, y, rotate }}
      initial={{ scale: 0.92, opacity: 0 }} animate={{ scale: 1, opacity: 1 }}
      exit={{ opacity: 0, scale: 0.9, transition: { duration: 0.18 } }}
      className="relative aspect-[9/16] h-[min(72vh,760px)] max-w-[92vw] cursor-grab touch-none overflow-hidden rounded-[28px] bg-black shadow-2xl active:cursor-grabbing">
      {url ? <video src={url} autoPlay loop muted={muted} playsInline className="pointer-events-none size-full object-cover" />
        : <div className="grid size-full place-items-center text-white/60">Loading…</div>}
      <motion.span style={{ opacity: good }} className="absolute left-5 top-6 rotate-[-12deg] rounded-xl border-4 border-[#30C46C] px-3 py-1 text-[22px] font-black text-[#30C46C]">GOOD</motion.span>
      <motion.span style={{ opacity: bad }} className="absolute right-5 top-6 rotate-[12deg] rounded-xl border-4 border-[#FF453A] px-3 py-1 text-[22px] font-black text-[#FF453A]">NOPE</motion.span>
      <motion.span style={{ opacity: up }} className="absolute bottom-8 left-1/2 -translate-x-1/2 rounded-xl border-4 border-[#FF9F0A] px-3 py-1 text-[22px] font-black text-[#FF9F0A]">CHANGES</motion.span>
    </motion.div>
  );
}
function RoundBtn({ label, color, onClick, children }: { label: string; color: string; onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" onClick={onClick} className="flex flex-col items-center gap-1.5">
      <span className="grid size-16 place-items-center rounded-full border-2 bg-white/5 transition active:scale-90" style={{ borderColor: color, color }}>{children}</span>
      <span className="text-[11.5px] font-bold text-white/70">{label}</span>
    </button>
  );
}

/* ------------------------------------------------------------- desktop notifications */
function DesktopAlerts() {
  const supported = typeof window !== 'undefined' && 'Notification' in window;
  const [perm, setPerm] = useState(supported ? Notification.permission : 'denied');
  if (!supported || perm === 'granted') return null;
  if (perm === 'denied') return <span className="text-3 hidden items-center gap-1 text-[12px] sm:inline-flex" title="Allow notifications for this site in your browser's settings"><BellOff className="size-3.5" />Desktop alerts blocked</span>;
  return <Button size="sm" variant="glass" icon={<Bell className="size-3.5" />} onClick={async () => setPerm(await Notification.requestPermission())}>Turn on desktop alerts</Button>;
}
