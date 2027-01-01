/**
 * Everyone who ever wrote back: where they are, who looks after them, what happens next. Nobody drops off this list.
 * The server sorts people; anyone here can be moved. Red is somebody nobody is looking after.
 */
import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import clsx from 'clsx';
import { format, parseISO } from 'date-fns';
import { Check, ChevronDown, MailWarning, Search } from 'lucide-react';
import { usePeople } from '@/data/common';
import { ago, firstName } from '@/lib/format';
import { useToast } from '@/ui/toast';
import { Picker, Skeleton } from '@/ui/kit';
import { Chips, Initial, SectionTitle } from '@/m/ui';
import { useEveryone, useReplyActions, type Person, type Place } from './openReplies';

const PLACE: Record<Place, { label: string; color: string }> = {
  nobody: { label: 'Nobody has them', color: '#ff453a' },
  sales: { label: 'With sales', color: '#7c5cff' },
  sample: { label: 'Sample being made', color: '#ff9f0a' },
  sent: { label: 'Got the sample', color: '#34d3a0' },
  meeting: { label: 'Meeting', color: '#34d3a0' },
  answered: { label: 'We answered', color: '#5ac8fa' },
  away: { label: 'Away', color: '#a0a0aa' },
  auto: { label: 'Automatic replies', color: '#a0a0aa' },
  no: { label: 'Said no', color: '#a0a0aa' },
};
const ORDER: Place[] = ['nobody', 'sales', 'sample', 'sent', 'meeting', 'answered', 'away', 'auto', 'no'];
const FOLDED: Place[] = ['away', 'auto', 'no'];
const title = (p: Person) => { const n = p.name.trim(); return !n || /^there$/i.test(n) ? p.email : n; };
/** A yes with no maker counts too: somebody has to have it. */
const alone = (p: Person) => p.place === 'nobody' || (p.place === 'sample' && p.why === 'Nobody is making it');
const HOUR = 3600_000;

export default function Everyone() {
  const q = useEveryone(true);
  const people = usePeople();
  const [filter, setFilter] = useState<'all' | Place>('all');
  const [find, setFind] = useState('');
  const [open, setOpen] = useState<Set<Place>>(new Set());
  const name = useMemo(() => new Map((people.data ?? []).map((p) => [p.id, firstName(p.full_name) ?? ''])), [people.data]);
  const sales = useMemo(() => (people.data ?? []).filter((p) => p.is_active && p.role === 'sales').sort((a, b) => (a.full_name ?? '').localeCompare(b.full_name ?? '')), [people.data]);
  if (q.isLoading) return <div className="mt-3.5 grid gap-2"><Skeleton className="h-32 rounded-[28px]" /><Skeleton className="h-20 rounded-[22px]" /><Skeleton className="h-20 rounded-[22px]" /></div>;
  if (q.error || !q.data) return <p className="text-2 px-1 py-6">{(q.error as Error | null)?.message ?? 'The list could not be loaded.'}</p>;
  const all = q.data.people;
  const words = find.trim().toLowerCase();
  const shown = all.filter((p) => !words || `${p.name} ${p.email} ${p.said} ${p.inbox}`.toLowerCase().includes(words));
  const lost = all.filter(alone);
  const count = (v: Place) => shown.filter((p) => p.place === v).length;
  const places = ORDER.filter((v) => count(v) > 0 && (filter === 'all' || filter === v));

  return (
    <div>
      <div className={clsx('m-rise mt-3.5 rounded-[28px] p-5', lost.length ? 'bg-[#c9281d] text-white' : 'glass')}>
        <div className="flex items-end gap-3">
          <span className="m-display text-[46px] leading-none tracking-[-0.05em]">{lost.length || all.length}</span>
          <span className="pb-1 text-[16px] font-extrabold leading-tight">{lost.length ? `of ${all.length} people who wrote back ${lost.length === 1 ? 'has' : 'have'} nobody` : 'people wrote back, and every one has a place'}</span>
        </div>
        <p className={clsx('mt-2 text-[14px] leading-snug', lost.length ? 'text-white/85' : 'text-2')}>{lost.length ? 'Give each one to somebody. Admins get an alert after 2 hours.' : 'Nobody is left waiting without somebody.'}</p>
      </div>
      <Mailboxes boxes={q.data.boxes} />

      <label className="glass mt-2 flex h-12 items-center gap-2.5 rounded-full px-4">
        <Search className="text-2 size-4" aria-hidden />
        <input aria-label="Find someone" value={find} onChange={(e) => setFind(e.target.value)} placeholder="Find a name, an email or something they wrote" className="min-w-0 flex-1 bg-transparent text-[15px] outline-none" />
      </label>
      <div className="mt-2"><Chips label="Where they are" value={filter} onChange={setFilter} options={[{ v: 'all' as const, label: 'All', n: shown.length }, ...ORDER.filter((v) => count(v) > 0).map((v) => ({ v, label: PLACE[v].label, n: count(v) }))]} /></div>

      {places.length === 0 && <p className="text-2 glass mt-3.5 rounded-[24px] px-5 py-8 text-center text-[14px]">{words ? 'Nobody matches that.' : 'Nobody has written back yet.'}</p>}
      {places.map((v) => {
        const rows = shown.filter((p) => p.place === v);
        const fold = filter === 'all' && !words && FOLDED.includes(v) && !open.has(v);
        return fold ? (
          <button key={v} type="button" aria-expanded={false} onClick={() => setOpen((s) => new Set(s).add(v))} className="m-press glass mt-3 flex w-full items-center gap-3 rounded-[20px] px-4 py-3.5 text-left text-[15px] font-extrabold">
            <span className="flex-1">{PLACE[v].label}</span><span className="text-2 text-[14px]">{rows.length}</span><ChevronDown className="size-4" />
          </button>
        ) : (
          <div key={v}>
            <SectionTitle right={`${rows.length}`}>{PLACE[v].label}</SectionTitle>
            <div className="grid gap-1.5">{rows.map((p) => <Row key={p.lead_id} p={p} owner={p.owner_id ? name.get(p.owner_id) : undefined} sales={sales} />)}</div>
          </div>
        );
      })}
    </div>
  );
}

function Mailboxes({ boxes }: { boxes: { address: string; ok: boolean; problem: string; checked_at: string }[] }) {
  const [open, setOpen] = useState(false);
  const last = boxes.reduce((t, b) => Math.max(t, Date.parse(b.checked_at)), 0);
  const bad = boxes.filter((b) => !b.ok || b.problem);
  const stale = last > 0 && Date.now() - last > 3 * HOUR;
  const red = stale || bad.length > 0;
  return (
    <div className="glass mt-2 rounded-[22px]">
      <button type="button" aria-expanded={open} onClick={() => setOpen((v) => !v)} className="m-press flex w-full items-center gap-3 px-4 py-3 text-left text-[14px] font-bold">
        <span className={clsx('grid size-8 flex-none place-items-center rounded-full', red ? 'bg-bad/20 text-bad' : 'bg-[#34d3a0]/20 text-[#34d3a0]')}>{red ? <MailWarning className="size-4" /> : <Check className="size-4" />}</span>
        <span className="min-w-0 flex-1">
          {!last ? 'The hourly check of every mailbox has not run yet' : stale ? `The mailboxes were last checked ${ago(new Date(last).toISOString())}. It should be every hour.`
            : `${boxes.length - bad.length} of ${boxes.length} mailboxes are fine`}
          {last > 0 && !stale && <span className="text-2 block text-[13px] font-semibold">{`Every mailbox was checked ${ago(new Date(last).toISOString())}`}</span>}
        </span>
        <ChevronDown className={clsx('size-4 transition-transform', open && 'rotate-180')} />
      </button>
      {open && boxes.length > 0 && (
        <ul className="border-t border-[var(--fill-2)] px-4 py-3 text-[13px]">
          {[...bad, ...boxes.filter((b) => !bad.includes(b))].map((b) => <li key={b.address} className="flex flex-wrap justify-between gap-x-3 py-1"><span className="font-bold">{b.address}</span><span className={b.problem ? 'text-bad' : 'text-2'}>{b.problem || 'Fine'}</span></li>)}
        </ul>
      )}
    </div>
  );
}

function Row({ p, owner, sales }: { p: Person; owner?: string; sales: { id: string; full_name: string | null }[] }) {
  const act = useReplyActions();
  const toast = useToast();
  const [more, setMore] = useState(false);
  const [day, setDay] = useState(false);
  const [busy, setBusy] = useState(false);
  const red = alone(p);
  const silent = ['sent', 'answered'].includes(p.place) ? Math.floor((Date.now() - Math.max(Date.parse(p.ours_at ?? p.said_at ?? ''), Date.parse(p.said_at ?? p.ours_at ?? ''))) / (24 * HOUR)) : 0;
  const to = p.reply_id && ['sales', 'nobody', 'away', 'answered'].includes(p.place) ? `/samples/reply/${p.reply_id}` : ['sample', 'sent', 'meeting'].includes(p.place) ? `/samples/card/${p.lead_id}` : null;
  const move = async (v: string) => {
    if (v === 'away') { setDay(true); return; }
    const [what, user] = v.split(':') as ['sales' | 'sample' | 'meeting' | 'no', string | undefined];
    setBusy(true);
    try {
      await act.place(p.lead_id, what, user);
      toast({ title: what === 'sales' ? `${firstName(sales.find((s) => s.id === user)?.full_name)} has them now and got an alert` : what === 'sample' ? 'The sample makers have them' : what === 'meeting' ? 'On the meetings list' : 'Closed. No more emails.', tone: 'success' });
    } catch (e) { toast({ title: (e as Error).message, tone: 'danger' }); }
    finally { setBusy(false); }
  };
  return (
    <div className={clsx('glass rounded-[22px] p-3.5', red && 'shadow-[inset_0_0_0_1.5px_rgba(255,69,58,.6)]', busy && 'opacity-60')}>
      <button type="button" aria-expanded={more} onClick={() => setMore((v) => !v)} className="flex w-full items-start gap-3 text-left">
        <Initial name={title(p)} size={38} />
        <span className="min-w-0 flex-1">
          <span className="flex items-baseline justify-between gap-2"><span className="truncate font-extrabold">{title(p)}</span><span className="text-2 flex-none text-[12px] font-bold">{p.said_at ? ago(p.said_at) : ''}</span></span>
          <span className={clsx('mt-0.5 text-[14px] leading-snug', more ? 'block max-h-[300px] overflow-y-auto whitespace-pre-wrap' : 'line-clamp-1')}>{p.said ? `“${p.said.trim()}”` : 'No words, see the card'}</span>
          <span className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[13px] font-bold">
            <span className="flex items-center gap-1.5"><span aria-hidden className="size-2 rounded-full" style={{ background: red ? '#ff453a' : PLACE[p.place].color }} /><span className="first-letter:uppercase">{p.why}</span></span>
            {owner && <span className="text-2">{`· ${owner} has them`}</span>}
            {p.next_on && <span className="text-2">{`· ${format(parseISO(p.next_on), 'EEE d MMM')}`}</span>}
            {silent >= 3 && <span className="text-[#ff9f0a]">{`· quiet for ${silent} days`}</span>}
          </span>
          {p.problem && <span className="mt-1 block text-[13px] font-semibold text-bad first-letter:uppercase">{p.problem}</span>}
        </span>
      </button>
      {(more || red) && (
        <div className="mt-3 flex flex-wrap items-center gap-2 pl-[50px]">
          {to && <Link to={to} className="m-press flex h-9 items-center rounded-full bg-[var(--btn)] px-4 text-[13px] font-extrabold text-[color:var(--btn-text)]">Open</Link>}
          {p.stopped ? <span className="text-2 text-[13px] font-semibold">They asked us to stop. Nobody can write to them.</span> : (
            <Picker value={null} placeholder={red ? 'Give them to…' : 'Move them to…'} onChange={(v: string) => void move(v)} options={[...sales.map((s) => ({ value: `sales:${s.id}`, label: s.full_name ?? '' })),
              { value: 'sample', label: 'The sample makers' }, { value: 'meeting', label: 'Meetings' }, { value: 'away', label: 'Write again on a day' }, { value: 'no', label: "It's a no, close it" }]} />
          )}
          {day && <label className="fill flex h-9 items-center gap-2 rounded-full px-3 text-[13px] font-bold">On
            <input type="date" aria-label={`Day to write to ${title(p)} again`} min={format(new Date(), 'yyyy-MM-dd')} className="bg-transparent outline-none [color-scheme:light_dark]"
              onChange={(e) => { const d = e.target.value; if (d) act.place(p.lead_id, 'away', null, d).then(() => { setDay(false); toast({ title: `They get the first email again on ${format(parseISO(d), 'EEE d MMM')}`, tone: 'success' }); }, (x: Error) => toast({ title: x.message, tone: 'danger' })); }} /></label>}
          {more && <span className="text-2 basis-full text-[12px] font-semibold">{`${p.email} · wrote to ${p.inbox || 'us'}`}</span>}
        </div>
      )}
    </div>
  );
}
