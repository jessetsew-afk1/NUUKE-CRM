/**
 * One reply to take over: what they wrote, what we had offered, the answer (it goes from the same inbox, in the same
 * thread), and what happens next. Someone away shows the day they're emailed again; an angry one can only be closed.
 */
import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import clsx from 'clsx';
import { format, parseISO } from 'date-fns';
import { CalendarCheck2, CalendarClock, Clapperboard, Copy, Mail, ShieldAlert, UserRound, X } from 'lucide-react';
import { useAuth } from '@/app/auth';
import { usePeople } from '@/data/common';
import { ago, dateTime, firstName } from '@/lib/format';
import { useToast } from '@/ui/toast';
import { Button, Picker, Skeleton, Textarea } from '@/ui/kit';
import { HoldButton, Initial, SectionTitle } from '@/m/ui';
import { BackButton } from '@/m/sheet';
import { OFFER, offerOf, who } from './data';
import { isOpen, useOpenReply, useReplyActions, type OpenReply, type Outcome } from './openReplies';

/** What else we do, to ask about when they don't want what we offered. */
const ELSE: [string, string][] = [
  ['Website', 'a website'], ['Publishing', 'getting the book published'], ['Marketing', 'social media marketing'], ['Video', 'video editing'], ['App', 'an app'], ['Branding', 'branding'],
];
const callName = (n: string) => { const f = firstName(n.trim()); return !f || /^there$/i.test(f) ? '' : /^dr\.?$/i.test(f) ? `Dr. ${n.trim().split(/\s+/).pop()}` : f; };
const notThis = (r: OpenReply) => /doesn't want/i.test(r.why);
/** They went quiet: after the sample, or after we answered. */
const quiet = (r: OpenReply) => /no answer yet/i.test(r.why);
const starter = (r: OpenReply) => {
  const hi = callName(r.lead.name);
  return `Hi${hi ? ` ${hi}` : ''},\n\n${notThis(r) ? "Thanks for letting me know, that makes sense.\n\nIs there anything else you'd like a hand with this year?"
    : /sample/i.test(r.why) ? `Just checking you got ${{ free_cover: 'the cover ideas', free_read: 'the free read', free_clips: 'the clips', free_prototype: 'the screens' }[offerOf(r.lead)]}. What did you think?` : quiet(r) ? 'Just checking you saw my last email. Is this still something you want a hand with?' : ''}`;
};
/** Claude's draft ends with a signature; the server adds the right one. */
const unsigned = (t: string) => t.replace(/\n+(?:[A-Z][\w.' -]{1,30}\n)?(?:NUUKE|Story&House)[\s\S]*$/, '').trim();

export default function ReplyPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { profile } = useAuth();
  const q = useOpenReply(Number(id) || null);
  const people = usePeople();
  const act = useReplyActions();
  const toast = useToast();
  const [text, setText] = useState<string | null>(null);
  const [busy, setBusy] = useState('');
  const [picking, setPicking] = useState(false);
  const reply = q.data?.reply;
  const key = reply ? `${reply.id}:${reply.said_at}` : '';
  useEffect(() => { setText(null); setPicking(false); }, [key]);
  const back = () => (window.history.length > 1 ? navigate(-1) : navigate('/samples/replies'));
  if (q.isLoading) return <div className="mx-auto grid max-w-[760px] gap-2 pt-2"><Skeleton className="h-44 rounded-[30px]" /><Skeleton className="h-40 rounded-[24px]" /></div>;
  if (!reply || !q.data) return <div className="mx-auto max-w-[760px]"><BackButton label="Back" onClick={back} /><p className="text-2 py-10 text-center">{q.error ? (q.error as Error).message : 'This reply is with someone else, or it was removed.'}</p></div>;

  const r = reply;
  const { thread, draft } = q.data;
  const runs = profile?.role === 'admin' || !!profile?.is_sales_lead;
  const mine = r.owner_id === profile?.id;
  const owner = r.owner_id ? firstName(people.data?.find((p) => p.id === r.owner_id)?.full_name) : '';
  const first = callName(r.lead.name) || 'them';
  const open = isOpen(r);
  const body = text ?? (r.problem && r.answer ? r.answer : draft ? unsigned(draft) : starter(r));
  const run = async (what: string, fn: () => Promise<unknown>, ok: string, leave = false) => {
    setBusy(what);
    try { await fn(); toast({ title: ok, tone: 'success' }); if (leave) navigate('/samples/replies'); }
    catch (e) { toast({ title: (e as Error).message, tone: 'danger' }); }
    finally { setBusy(''); }
  };
  const finish = (o: Outcome, ok: string, day?: string) => run(o, () => act.finish(r.id, o, day), ok, o !== 'by_hand');
  const late = r.status === 'new' && Date.now() - Date.parse(r.said_at) > 3600_000;
  const headline = r.kind === 'care' ? 'Don’t answer this one'
    : r.kind === 'away' ? (r.status === 'sent' ? 'Emailed again' : r.status === 'waiting' && r.back_on ? `Back ${format(parseISO(r.back_on), 'EEEE, MMMM d')}` : r.status === 'skipped' ? 'Won’t be emailed again' : 'No day given')
      : r.status === 'sending' ? 'Your answer is going out'
        : r.status === 'answered' ? 'Answered'
          : r.status === 'done' ? 'Finished'
            : r.status === 'later' ? `Back to them ${r.follow_on ? format(parseISO(r.follow_on), 'EEE d MMM') : ''}`
              : mine ? `${first} is waiting for you` : r.owner_id ? `${first} is waiting for ${owner}` : `${first} is waiting. Take over?`;

  return (
    <div className="mx-auto max-w-[760px] pb-10">
      <div className="flex items-center gap-2.5">
        <BackButton label="Back" onClick={back} />
        <span className="flex-1" />
        {open && r.kind === 'sales' && <span className={clsx('flex h-9 items-center rounded-full px-3.5 text-[13px] font-extrabold', late ? 'bg-bad/20 text-bad' : 'fill')}>{`Wrote ${ago(r.said_at)}`}</span>}
      </div>

      <h1 className={clsx('m-display m-rise mt-5 px-1 text-[36px] leading-[1] tracking-[-0.04em] sm:text-[44px]', r.kind === 'care' && 'text-bad')}>{headline}</h1>
      <div className="mt-4 flex items-center gap-3 px-1">
        <Initial name={r.lead.name || r.lead.email} size={48} />
        <div className="min-w-0 flex-1">
          <div className="truncate text-[17px] font-extrabold">{who(r.lead)}</div>
          <div className="text-2 truncate text-[13px] font-semibold">{`${r.lead.email} · wrote to ${r.lead.inbox || 'us'}`}</div>
        </div>
      </div>

      <div className="m-rise m-paper mt-4 rounded-[26px] bg-white p-5 text-[#0b0b10]">
        <div className="text-[12px] font-extrabold text-[#6e6e76]">{`They wrote · ${dateTime(r.said_at)}`}</div>
        <p className="mt-2 max-h-[320px] overflow-y-auto whitespace-pre-wrap text-[18px] font-bold leading-snug">{r.said}</p>
        {r.kind === 'sales' && (
          <p className="mt-3 border-t border-black/10 pt-3 text-[14px] leading-snug text-[#45454d]">
            {notThis(r) ? <>We offered <b>{OFFER[offerOf(r.lead)].what}</b> and they don't need it. Find out what they do need.</> : quiet(r) ? <>{/sample/i.test(r.why) ? <>They got <b>{OFFER[offerOf(r.lead)].what}</b> and haven't said anything since.</> : <>We answered and they haven't written back.</>} One friendly line, or close it.</>
              : <>We offered <b>{OFFER[offerOf(r.lead)].what}</b>. This one <b>{r.why}</b>.</>}
          </p>
        )}
        {r.kind === 'care' && <p className="mt-3 flex items-start gap-2 border-t border-black/10 pt-3 text-[14px] leading-snug text-[#45454d]"><ShieldAlert className="mt-0.5 size-4 flex-none text-[#d92d20]" />They're angry or mention a lawyer. Nobody in sales sees this and no more emails go to them. Close it once you've read it.</p>}
        {r.kind === 'away' && r.status === 'waiting' && <p className="mt-3 border-t border-black/10 pt-3 text-[14px] leading-snug text-[#45454d]">The first email goes to them again that day, at about 10 in the morning their time. If they write or someone answers them before then, it doesn't.</p>}
      </div>

      {r.problem && <p role="alert" className="mt-3 rounded-[20px] bg-bad/12 p-3.5 text-[14px] font-semibold text-bad">{r.problem}</p>}

      {r.kind === 'away' && runs && r.status !== 'sent' && (
        <div className="glass mt-3 flex flex-wrap items-center gap-3 rounded-[24px] p-4">
          <label className="flex flex-1 items-center gap-2 text-[14px] font-bold"><CalendarClock className="size-4" aria-hidden />Email again on
            <input type="date" aria-label="Day to email them again" min={format(new Date(), 'yyyy-MM-dd')} value={r.status === 'waiting' ? r.back_on ?? '' : ''} className="fill h-10 rounded-full px-3 outline-none [color-scheme:light_dark]"
              onChange={(e) => { const d = e.target.value; if (d) void run('day', () => act.backOn(r.id, d), `They get the first email again on ${format(parseISO(d), 'EEE d MMM')}`); }} />
          </label>
          {r.status !== 'skipped' && <Button variant="ghost" onClick={() => run('never', () => act.backOn(r.id, null), `${who(r.lead)} won't be emailed again`)}>Don't email again</Button>}
        </div>
      )}
      {r.kind === 'care' && open && <HoldButton tone="red" className="mt-4" busy={busy === 'no'} onDone={() => void finish('no', 'Closed. Nobody writes to them again.')}>Hold to close it</HoldButton>}

      {r.kind === 'sales' && open && r.status !== 'sending' && (
        <>
          {!mine && <Button className="mt-4" size="lg" variant="primary" icon={<UserRound className="size-4" />} loading={busy === 'take'} onClick={() => run('take', () => act.take(r.id), 'It’s yours now')}>{r.owner_id ? `Take it over from ${owner}` : "I've got it"}</Button>}
          <SectionTitle right={r.can_send ? `from ${r.lead.inbox || 'the same inbox'}` : undefined}>Your answer</SectionTitle>
          {r.can_send ? (
            <>
              {notThis(r) && (
                <div className="mb-2 flex flex-wrap items-center gap-1.5">
                  <span className="text-2 mr-1 text-[13px] font-bold">Ask about</span>
                  {ELSE.map(([label, words]) => (
                    <button key={label} type="button" className="m-press glass h-9 rounded-full px-3.5 text-[13px] font-bold"
                      onClick={() => setText(/this year(?:, like .*)?\?\s*$/.test(body) ? body.replace(/ this year(?:, like (.*?))?\?\s*$/, (_m, had?: string) => ` this year, like ${had && !had.includes(words) ? `${had} or ${words}` : words}?`) : `${body.trimEnd()}\n\nDo you need any help with ${words}?`)}>{label}</button>
                  ))}
                </div>
              )}
              <Textarea aria-label="Your answer" value={body} onChange={(e) => setText(e.target.value)} rows={Math.min(16, Math.max(7, body.split('\n').length + 2))} />
              <p className="text-2 mt-2 px-1 text-[13px]">{draft && text == null && !r.problem ? 'Claude wrote this draft. Change anything you like. ' : ''}It goes in the same email thread, and the signature is added for you.</p>
              <HoldButton tone="iris" className="mt-3" busy={busy === 'send'} disabled={body.trim().length < 10 || body.trim() === starter(r).trim() && !notThis(r) && !quiet(r)} onDone={() => void run('send', () => act.answer(r.id, body), 'Sending it. It leaves in a few minutes.')}>{`Hold to send to ${first}`}</HoldButton>
            </>
          ) : (
            <div className="glass rounded-[24px] p-4 text-[14px] leading-relaxed">
              <p>That department's emails are switched off, so the app can't send from <b>{r.lead.inbox}</b>. Answer them from that inbox in Gmail, then press <b>I answered it in Gmail</b>.</p>
              <Button className="mt-3" icon={<Copy className="size-4" />} onClick={() => void navigator.clipboard.writeText(r.lead.email).then(() => toast({ title: 'Email address copied', tone: 'success' }))}>Copy their address</Button>
            </div>
          )}
        </>
      )}

      {r.kind === 'sales' && r.status !== 'sending' && r.status !== 'done' && (
        <>
          <SectionTitle>What happens next</SectionTitle>
          <div className="grid gap-1.5 sm:grid-cols-2">
            <Next icon={<Clapperboard className="size-5" />} title="They want the free sample" sub="Goes to the sample makers now" busy={busy === 'sample'} onClick={() => void finish('sample', 'The sample makers have it')} />
            <Next icon={<CalendarCheck2 className="size-5" />} title="They want a meeting" sub="An admin books it with a closer" busy={busy === 'meeting'} onClick={() => void finish('meeting', 'It’s on the meetings list')} />
            <Next icon={<CalendarClock className="size-5" />} title="Come back to them later" sub="Pick a day, get an alert" on={picking} onClick={() => setPicking((v) => !v)} />
            <Next icon={<X className="size-5" />} title="It's a no" sub="Close it, no more emails" busy={busy === 'no'} onClick={() => void finish('no', 'Closed')} />
            {open && <Next icon={<Mail className="size-5" />} title="I answered it in Gmail" sub="Takes it off the list" busy={busy === 'by_hand'} onClick={() => void finish('by_hand', 'Marked as answered')} />}
          </div>
          {picking && (
            <label className="glass mt-2 flex items-center gap-3 rounded-[20px] p-4 text-[14px] font-bold">Remind me on
              <input type="date" aria-label="Remind me on" min={format(new Date(Date.now() + 86400_000), 'yyyy-MM-dd')} className="fill h-10 rounded-full px-3 outline-none [color-scheme:light_dark]"
                onChange={(e) => { const d = e.target.value; if (d) void finish('later', `You'll get an alert on ${format(parseISO(d), 'EEE d MMM')}`, d); }} />
            </label>
          )}
        </>
      )}

      {runs && r.kind === 'sales' && r.status !== 'sending' && (
        <>
          <SectionTitle>Who has it</SectionTitle>
          <Picker value={r.owner_id ?? ''} placeholder="Nobody yet" onChange={(u) => { if (u) void run('give', () => act.give(r.id, u), 'Handed over. They got an alert.'); }}
            options={(people.data ?? []).filter((p) => p.is_active && p.role === 'sales').map((p) => ({ value: p.id, label: p.full_name ?? '' }))} />
        </>
      )}

      {thread.length > 0 && (
        <>
          <SectionTitle right={`${thread.length}`}>The email thread</SectionTitle>
          <div className="grid gap-1.5">
            {thread.map((m) => (
              <div key={m.id} className={clsx('rounded-[20px] px-4 py-3 text-[14px]', m.direction === 'in' ? 'mr-6 rounded-bl-md bg-[var(--fill)]' : 'ml-6 rounded-br-md bg-iris/15')}>
                <div className="text-2 flex items-center gap-1.5 text-[12px] font-extrabold"><Mail className="size-3.5" />{`${m.direction === 'in' ? who(r.lead) : m.inbox} · ${dateTime(m.at)}`}</div>
                {m.body && <div className="mt-1 whitespace-pre-wrap leading-snug [overflow-wrap:anywhere]">{m.body}</div>}
              </div>
            ))}
          </div>
        </>
      )}
      {runs && <p className="mt-6 text-center"><Link to="/samples/replies" className="text-2 text-[13px] font-bold underline">All replies</Link></p>}
    </div>
  );
}

function Next({ icon, title, sub, onClick, busy, on }: { icon: React.ReactNode; title: string; sub: string; onClick: () => void; busy?: boolean; on?: boolean }) {
  return (
    <button type="button" onClick={onClick} disabled={busy} aria-expanded={on} className={clsx('m-press glass flex items-center gap-3 rounded-[20px] px-4 py-3 text-left disabled:opacity-50', on && 'shadow-[inset_0_0_0_1.5px_var(--color-iris)]')}>
      <span className="fill grid size-10 flex-none place-items-center rounded-full">{icon}</span>
      <span className="min-w-0"><span className="block font-extrabold">{title}</span><span className="text-2 block text-[13px]">{busy ? 'Working…' : sub}</span></span>
    </button>
  );
}
