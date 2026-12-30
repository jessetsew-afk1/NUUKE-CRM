/**
 * The closer's card for a prospect from outreach: when the call is (their time and Pakistan time),
 * who they are in ten seconds, what we made them and whether they watched it, the whole email
 * thread, and a short plan. Outcomes are logged on Meetings, as for every other call.
 */
import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import type { SupabaseClient } from '@supabase/supabase-js';
import clsx from 'clsx';
import { CalendarDays, Eye, Mail, Video } from 'lucide-react';
import { must, supabase } from '@/lib/supabase';
import { useAuth } from '@/app/auth';
import { dateTime, firstName } from '@/lib/format';
import { PKT, fmtIn, zoneMeta } from '@/lib/timezones';
import type { Meeting } from '@/lib/types';
import { Skeleton } from '@/ui/kit';
import { HoldButton, Initial, SectionTitle } from '@/m/ui';
import { useToast } from '@/ui/toast';
import { OFFER, hms, offerOf, useFileUrls, useSample, useTick, who } from './data';

export default function CloserCard() {
  const { id } = useParams();
  const { profile } = useAuth();
  const q = useSample(Number(id));
  const now = useTick();
  const meetingId = q.data?.sample.meeting_id ?? null;
  const meeting = useQuery({
    queryKey: ['samples', 'meeting', meetingId], enabled: meetingId != null,
    queryFn: async () => (must(await supabase.from('meetings').select('*').eq('id', meetingId!).limit(1)) as Meeting[])[0] ?? null,
  });
  const urls = useFileUrls((q.data?.clips ?? []).map((c) => c.storage_path));
  if (q.isLoading) return <div className="grid gap-2 pt-2"><Skeleton className="h-40 rounded-[30px]" /><Skeleton className="h-28 rounded-[24px]" /></div>;
  if (!q.data) return <p className="text-2 py-10 text-center">This prospect isn't yours, or the card was removed.</p>;
  const { sample: s, clips, thread, chat } = q.data;
  const tz = s.meeting_tz || 'America/New_York';
  const at = meeting.data?.starts_at ?? s.meeting_time;
  const left = at ? (Date.parse(at) - now) / 1000 : null;
  const join = meeting.data?.location && /^https?:\/\//.test(meeting.data.location) ? meeting.data.location : null;
  const first = firstName(s.name) || s.email.split('@')[0];
  const mail = thread.filter((m) => !m.ext_id.startsWith('draft:'));
  const theySaid = s.meeting_quote || s.last_reply;
  const notes = chat.filter((c) => c.kind === 'message');

  return (
    <div className="pb-8">
      <div className="m-rise rounded-[30px] bg-white p-5 text-[#0b0b10]">
        <div className="flex items-center gap-3">
          <Initial name={s.name || s.email} size={52} />
          <div className="min-w-0 flex-1">
            <div className="m-display truncate text-[24px] tracking-[-0.03em]">{who(s)}</div>
            <div className="truncate text-[13px] font-bold text-[#6e6e76]">{`${OFFER[offerOf(s)].label} · via ${s.inbox || 'outreach'}`}</div>
          </div>
        </div>
        {at ? (
          <>
            <div className="m-display tabular mt-5 text-[44px] leading-none">{left != null && left > 0 ? hms(left) : left != null && left > -3600 ? 'Now' : 'Done'}</div>
            <div className="mt-1.5 text-[14px] font-bold">{`${fmtIn(at, tz, 'full')} ${zoneMeta(tz).short || zoneMeta(tz).label} (their time)`}</div>
            <div className="text-[13px] font-bold text-[#6e6e76]">{`${fmtIn(at, PKT, 'full')} PKT (yours)`}</div>
          </>
        ) : <div className="mt-4 font-bold text-[#ff9f0a]">No time set yet. An admin picks it when they give it to a closer.</div>}
        <div className="mt-4 flex gap-1.5">
          {join ? (
            <a href={join} target="_blank" rel="noreferrer" className="m-press flex h-12 flex-1 items-center justify-center gap-2 rounded-full bg-[#0b0b10] font-extrabold text-white"><Video className="size-4" />Join the call</a>
          ) : (
            <span className="flex h-12 flex-1 items-center justify-center gap-2 rounded-full bg-[#f2f2f6] text-[14px] font-extrabold text-[#6e6e76]"><Video className="size-4" />Meet link comes with the invite</span>
          )}
          <Link to={profile?.role === 'admin' ? '/admin/meetings' : '/sales/meetings'} className="m-press grid size-12 place-items-center rounded-full bg-[#f2f2f6]" aria-label="Open Meetings"><CalendarDays className="size-5" /></Link>
        </div>
      </div>

      <SectionTitle>In ten seconds</SectionTitle>
      <div className="glass rounded-[24px] p-4 text-[15px] leading-relaxed">
        <p><b>{first}</b>{s.business ? ` runs ${s.business}` : ''}{s.niche ? ` (${s.niche})` : ''}.{s.pain ? ` Pain: ${s.pain}` : ''}</p>
        <p className="mt-1.5">{`We made ${OFFER[offerOf(s)].what}. `}{s.views ? <>They opened it <b>{s.views}×</b>{s.last_viewed_at ? `, last ${dateTime(s.last_viewed_at)}` : ''}.</> : 'They have not opened it yet: walk them through it on the call.'}</p>
        {theySaid && <p className="mt-2.5 rounded-2xl bg-[var(--fill)] px-3.5 py-2.5 text-[14px]">{`“${theySaid.trim().slice(0, 400)}”`}</p>}
      </div>

      {clips.length > 0 && (
        <>
          <SectionTitle right={<span className="inline-flex items-center gap-1"><Eye className="size-3.5" />{s.views}</span>}>What we sent</SectionTitle>
          <div className="grid grid-cols-3 gap-1.5">
            {clips.map((c) => {
              const url = urls.data?.get(c.storage_path);
              const video = /\.(mp4|mov|m4v|webm)$/i.test(c.file_name);
              return (
                <a key={c.id} href={url} target="_blank" rel="noreferrer" className="relative aspect-[9/16] overflow-hidden rounded-[18px] bg-[#1c1c21]">
                  {url && (video ? <video src={url} muted playsInline preload="metadata" className="size-full object-cover" /> : <img src={url} alt={c.file_name} className="size-full object-cover" />)}
                </a>
              );
            })}
          </div>
        </>
      )}

      <SectionTitle>Your plan</SectionTitle>
      <div className="glass rounded-[24px] p-4">
        {[
          `Open with their words: "${(theySaid || 'what made you say yes?').trim().slice(0, 80)}${(theySaid ?? '').length > 80 ? '…' : ''}"`,
          `Show the ${OFFER[offerOf(s)].label.toLowerCase()} on screen and ask what they'd change.`,
          s.pain ? `Tie it to the pain: ${s.pain.slice(0, 90)}` : 'Find the pain: what is it costing them today?',
          'Offer the plan that fixes it, then ask for the start date.',
        ].map((t, i) => (
          <label key={t} className="flex cursor-pointer items-start gap-3 py-1.5 text-[14px] font-semibold">
            <input type="checkbox" className="mt-0.5 size-5 flex-none accent-[var(--color-iris)]" aria-label={`Step ${i + 1}`} />
            <span>{t}</span>
          </label>
        ))}
      </div>

      {mail.length > 0 && (
        <>
          <SectionTitle right={`${mail.length}`}>The email thread</SectionTitle>
          <div className="grid gap-1.5">
            {mail.map((m) => (
              <div key={m.id} className={clsx('rounded-[20px] px-4 py-3 text-[14px]', m.direction === 'in' ? 'rounded-bl-md bg-[var(--fill)]' : 'ml-6 rounded-br-md bg-iris/15')}>
                <div className="text-2 flex items-center gap-1.5 text-[12px] font-extrabold"><Mail className="size-3.5" />{`${m.direction === 'in' ? first : m.inbox} · ${dateTime(m.at)}`}</div>
                {m.body && <div className="mt-1 whitespace-pre-wrap leading-snug">{m.body}</div>}
              </div>
            ))}
          </div>
        </>
      )}
      {notes.length > 0 && (
        <>
          <SectionTitle>Team notes</SectionTitle>
          <div className="grid gap-1.5">{notes.map((n) => <div key={n.id} className="glass rounded-[18px] px-3.5 py-2.5 text-[14px]">{n.body}</div>)}</div>
        </>
      )}
      <Signed leadId={s.id} won={s.stage === 'won'} notes={s.notes} />
    </div>
  );
}

/** They signed: make their project with the same people the WhatsApp groups had, and open it. */
function Signed({ leadId, won, notes }: { leadId: number; won: boolean; notes: string }) {
  const navigate = useNavigate();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const existing = notes.match(/Project: \/projects\/(\d+)/)?.[1];
  if (won && existing) {
    return <Link to={`/projects/${existing}`} className="m-press mt-6 flex h-[58px] items-center justify-center rounded-full bg-mint font-extrabold text-[#04140d]">Open their project</Link>;
  }
  return (
    <HoldButton className="mt-6" tone="white" busy={busy} hint="Makes their project with you, the project manager who made the sample, and the admins, then opens it."
      onDone={async () => {
        setBusy(true);
        const { data, error } = await (supabase as unknown as SupabaseClient<any>).rpc('start_client_project', { p_lead: leadId }); // eslint-disable-line @typescript-eslint/no-explicit-any
        setBusy(false);
        if (error) { toast({ title: error.message, tone: 'danger' }); return; }
        toast({ title: 'Signed. Their project is ready.', tone: 'celebrate' });
        navigate(`/projects/${data}?new=1`);
      }}>
      Hold · they signed
    </HoldButton>
  );
}
