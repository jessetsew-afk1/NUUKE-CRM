/**
 * The closer's card for a prospect from outreach: when the call is (their time and Pakistan time),
 * who they are in ten seconds, what we made them and whether they watched it, the whole email
 * thread, and a short plan. After the call: No-show and Held log the meeting's outcome (the same
 * update as Meetings), and holding Won makes their project.
 */
import { useCallback, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { SupabaseClient } from '@supabase/supabase-js';
import clsx from 'clsx';
import { CalendarDays, Check, Eye, Mail, Play, Video } from 'lucide-react';
import { must, supabase } from '@/lib/supabase';
import { useAuth } from '@/app/auth';
import { dateTime, firstName } from '@/lib/format';
import { PKT, fmtIn, zoneMeta } from '@/lib/timezones';
import type { Meeting } from '@/lib/types';
import { Button, Panel, Skeleton } from '@/ui/kit';
import { HoldButton, Initial, SectionTitle } from '@/m/ui';
import { useLook } from '@/m/look';
import { BackButton } from '@/m/sheet';
import { useToast } from '@/ui/toast';
import { OFFER, hms, offerOf, priorityOf, useFileUrls, useSample, useTick, who, type Sample } from './data';
import { FilePlayer, kindOf, poster, type PlayFile } from './Player';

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
  const { midnight } = useLook();
  const navigate = useNavigate();
  const [plan, setPlan] = useState<Record<number, boolean>>({});
  const [play, setPlay] = useState<{ file: PlayFile; n: number } | null>(null);
  const closePlayer = useCallback(() => setPlay(null), []);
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
  const steps = [
    `Open with their words: "${(theySaid || 'what made you say yes?').trim().slice(0, 80)}${(theySaid ?? '').length > 80 ? '…' : ''}"`,
    `Show the ${OFFER[offerOf(s)].label.toLowerCase()} on screen and ask what they'd change.`,
    s.pain ? `Tie it to the pain: ${s.pain.slice(0, 90)}` : 'Find the pain: what is it costing them today?',
    'Offer the plan that fixes it, then ask for the start date.',
  ];
  const back = () => (window.history.length > 1 ? navigate(-1) : navigate('/samples'));

  return (
    <div className="pb-8">
      {midnight ? (
        <MidnightHead s={s} at={at} left={left} tz={tz} join={join} minutes={meeting.data?.duration_minutes ?? 30} place={q.data.source?.country} onBack={back} />
      ) : (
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
      )}

      {midnight ? <TenSeconds s={s} first={first} /> : (<>
      <SectionTitle>In ten seconds</SectionTitle>
      <div className="glass rounded-[24px] p-4 text-[15px] leading-relaxed">
        <p><b>{first}</b>{s.business ? ` runs ${s.business}` : ''}{s.niche ? ` (${s.niche})` : ''}.{s.pain ? ` Pain: ${s.pain}` : ''}</p>
        <p className="mt-1.5">{`We made ${OFFER[offerOf(s)].what}. `}{s.views ? <>They opened it <b>{s.views}×</b>{s.last_viewed_at ? `, last ${dateTime(s.last_viewed_at)}` : ''}.</> : 'They have not opened it yet: walk them through it on the call.'}</p>
        {theySaid && <p className="mt-2.5 rounded-2xl bg-[var(--fill)] px-3.5 py-2.5 text-[14px]">{`“${theySaid.trim().slice(0, 400)}”`}</p>}
      </div>
      </>)}

      {clips.length > 0 && (
        <>
          <SectionTitle right={<span className="inline-flex items-center gap-1"><Eye className="size-3.5" />{s.views}</span>}>What we sent</SectionTitle>
          <div className="grid grid-cols-3 gap-1.5">
            {clips.map((c) => {
              const url = urls.data?.get(c.storage_path);
              const video = /\.(mp4|mov|m4v|webm)$/i.test(c.file_name);
              const thumb = url && (video ? <video src={poster(url)} muted playsInline preload="metadata" className="size-full object-cover" /> : kindOf(c.file_name) === 'image' && <img src={url} alt={c.file_name} className="size-full object-cover" />);
              if (!midnight) {
                return (
                  <a key={c.id} href={url} target="_blank" rel="noreferrer" className="relative aspect-[9/16] overflow-hidden rounded-[18px] bg-[#1c1c21]">{thumb}</a>
                );
              }
              // In the app the clip opens here, full screen, instead of leaving for the browser.
              const n = clips.indexOf(c) + 1;
              return (
                <button key={c.id} type="button" disabled={!url} aria-label={`Play ${video ? `clip ${n}` : c.file_name}`}
                  onClick={() => url && setPlay({ file: { name: c.file_name, kind: kindOf(c.file_name), url }, n })}
                  className="m-press m-rise relative aspect-[9/14] overflow-hidden rounded-[16px] bg-[linear-gradient(160deg,#2a2a33,#121215)]" style={{ animationDelay: `${(n - 1) * 0.05}s` }}>
                  {thumb && <span className="absolute inset-0">{thumb}</span>}
                  <span className="absolute inset-x-0 bottom-0 h-14 bg-gradient-to-t from-black/55 to-transparent" />
                  {video && <span className="absolute left-1/2 top-[45%] grid size-9 -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full bg-white/90"><Play className="size-3.5 fill-[#0b0b10] text-[#0b0b10]" /></span>}
                  <span className="absolute inset-x-2 bottom-2 truncate text-left text-[11px] font-extrabold text-white [text-shadow:0_1px_6px_rgba(0,0,0,.5)]">{video ? `Clip ${n}` : c.file_name}</span>
                </button>
              );
            })}
          </div>
        </>
      )}

      <SectionTitle>{midnight ? 'Your plan for the call' : 'Your plan'}</SectionTitle>
      {midnight ? (
        // Separate rows, each with a round check that turns mint (CloserMeeting board).
        <div className="grid gap-1.5">
          {steps.map((t, i) => {
            const on = !!plan[i];
            return (
              <button key={t} type="button" aria-pressed={on} onClick={() => setPlan((x) => ({ ...x, [i]: !x[i] }))}
                className="m-press flex items-center gap-3 rounded-[18px] bg-[#121215] px-3.5 py-3 text-left text-[14px] font-semibold">
                <span className={clsx('grid size-[26px] flex-none place-items-center rounded-full border-2 transition-colors', on ? 'border-mint bg-mint' : 'border-[#3a3a42]')}>
                  <Check className={clsx('size-3 text-[#04140d] transition-opacity', on ? 'opacity-100' : 'opacity-0')} strokeWidth={3.6} />
                </span>
                <span className={clsx('min-w-0 transition-opacity', on && 'line-through opacity-50')}>{t}</span>
              </button>
            );
          })}
        </div>
      ) : (
      <div className="glass rounded-[24px] p-4">
        {steps.map((t, i) => (
          <label key={t} className="flex cursor-pointer items-start gap-3 py-1.5 text-[14px] font-semibold">
            <input type="checkbox" className="mt-0.5 size-5 flex-none accent-[var(--color-iris)]" aria-label={`Step ${i + 1}`} />
            <span>{t}</span>
          </label>
        ))}
      </div>
      )}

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
      <AfterTheCall s={s} meeting={meeting.data ?? null} left={left} midnight={midnight} />
      <FilePlayer file={play?.file ?? null} onClose={closePlayer} kicker={play ? (play.file.kind === 'video' ? `Clip ${play.n}` : play.file.name) : undefined}
        title={play ? who(s) : undefined} sub={play ? `What we sent ${first}` : undefined} />
    </div>
  );
}

/** The phone look's header: back, the live countdown pill, who, and one big Join capsule (CloserMeeting board). */
function MidnightHead({ s, at, left, tz, join, minutes, place, onBack }:
  { s: Sample; at: string | null; left: number | null; tz: string; join: string | null; minutes: number; place?: string | null; onBack: () => void }) {
  const live = left != null && left > 0;
  const now = left != null && left <= 0 && left > -3600;
  return (
    <>
      <div className="flex items-center gap-2.5">
        <BackButton label="Back" onClick={onBack} />
        <span className="flex-1" />
        {at ? (
          <span className={clsx('tabular flex h-9 items-center gap-2 rounded-full px-3.5 text-[13px] font-extrabold', live || now ? 'bg-[#0d2a20] text-[#5fe3b6]' : 'bg-[var(--fill)] text-[#9a9aa3]')}>
            <span className={clsx('size-2 rounded-full', live || now ? 'm-live bg-mint' : 'bg-[#6e6e76]')} />
            {live ? `Next meeting in ${hms(left!)}` : now ? 'Meeting now' : 'Meeting done'}
          </span>
        ) : <span className="flex h-9 items-center rounded-full bg-[#2a1f08] px-3.5 text-[13px] font-extrabold text-[#ffc46b]">No time yet</span>}
      </div>
      <div className="mt-[18px] flex items-center gap-3.5">
        <Initial name={s.name || s.email} size={64} />
        <div className="min-w-0">
          <div className="m-display m-word truncate text-[32px] tracking-[-0.04em]">{s.name.trim() || s.email}</div>
          <div className="text-2 mt-1 truncate">{[s.business, place].filter(Boolean).join(' · ') || OFFER[offerOf(s)].label}</div>
        </div>
      </div>
      {join ? (
        <a href={join} target="_blank" rel="noreferrer" className="m-press m-rise mt-4 flex h-[58px] items-center justify-center gap-2.5 rounded-full bg-white text-[17px] font-extrabold text-[#0b0b10]">
          <Video className="size-5" />{/meet\.google\./.test(join) ? 'Join Google Meet' : 'Join the call'}
        </a>
      ) : (
        <span className="mt-4 flex h-[58px] items-center justify-center gap-2.5 rounded-full bg-[var(--fill)] text-[15px] font-extrabold text-[#9a9aa3]"><Video className="size-5" />Meet link comes with the invite</span>
      )}
      <p className="mt-2 text-center text-[12px] text-[#6e6e76]">
        {at ? `${fmtIn(at, tz, 'full')} ${zoneMeta(tz).short || zoneMeta(tz).label} their time (${fmtIn(at, PKT, 'time')} PKT) · ${minutes} min` : 'An admin picks the time when they give it to a closer.'}
      </p>
    </>
  );
}

/** "In 10 seconds", the board's white card: who they are and what they want, then three numbers. */
function TenSeconds({ s, first }: { s: Sample; first: string }) {
  const hours = s.sent_at && (s.yes_at || s.stage_at) ? Math.max(0, Math.round((Date.parse(s.sent_at) - Date.parse(s.yes_at ?? s.stage_at)) / 3600_000)) : null;
  return (
    <div className="m-rise m-paper mt-[18px] rounded-[24px] bg-white p-4 text-[#0b0b10]" style={{ animationDelay: '.05s' }}>
      <div className="text-[12px] font-extrabold text-[#6e6e76]">In 10 seconds</div>
      <div className="m-display mt-1.5 text-[20px] leading-[1.2] tracking-[-0.02em]">
        {`${s.business ? `${first} runs ${s.business}${s.niche ? ` (${s.niche})` : ''}.` : `${first}${s.niche ? `, ${s.niche}` : ''}.`}${s.pain ? ` ${s.pain.replace(/\.$/, '')}.` : ''} We made `}
        <span className="text-iris">{OFFER[offerOf(s)].what}</span>.
      </div>
      <div className="mt-3 grid grid-cols-3 gap-1.5">
        {[
          [s.views ? `${s.views}×` : '0', 'opened it'],
          [hours == null ? '–' : hours < 1 ? '<1 h' : `${hours} h`, 'yes → sample'],
          [`P${priorityOf(s)}`, priorityOf(s) === 1 ? 'answered us' : 'a plain yes'],
        ].map(([n, l]) => (
          <div key={l} className="rounded-[14px] bg-[#f4f4f7] p-2.5">
            <div className="m-display text-[20px]">{n}</div>
            <div className="text-[11px] font-bold text-[#6e6e76]">{l}</div>
          </div>
        ))}
      </div>
      {(s.meeting_quote || s.last_reply) && <p className="mt-2.5 rounded-2xl bg-[#f4f4f7] px-3.5 py-2.5 text-[14px] leading-snug">{`“${(s.meeting_quote || s.last_reply).trim().slice(0, 400)}”`}</p>}
    </div>
  );
}

/**
 * After the call: No-show and Held log the meeting's outcome with the same update the Meetings page makes;
 * holding Won makes their project, as "Hold · they signed" did. Pinned above the tab bar, like the board (in the
 * classic look, a glass bar: above its tab bar on a phone, at the foot of the page on a computer).
 */
function AfterTheCall({ s, meeting, left, midnight }: { s: Sample; meeting: Meeting | null; left: number | null; midnight: boolean }) {
  const qc = useQueryClient();
  const toast = useToast();
  const navigate = useNavigate();
  const [busy, setBusy] = useState<string | null>(null);
  const existing = s.notes.match(/Project: \/projects\/(\d+)/)?.[1];
  // Outcomes count once the call has started (5 minutes' grace for an early start).
  const can = !!meeting && (left == null || left <= 5 * 60);
  const set = async (status: 'no_show' | 'completed') => {
    if (!meeting) return;
    setBusy(status);
    const { error } = await supabase.from('meetings').update({ status }).eq('id', meeting.id);
    setBusy(null);
    if (error) { toast({ title: error.message, tone: 'danger' }); return; }
    void qc.invalidateQueries({ queryKey: ['meetings'] });
    void qc.invalidateQueries({ queryKey: ['sales-stats'] });
    void qc.invalidateQueries({ queryKey: ['samples', 'meeting', meeting.id] });
    toast({ title: status === 'no_show' ? 'Logged as a no-show' : 'Logged as held', body: 'It shows on Meetings like every other call.', tone: 'success' });
  };
  const won = async () => {
    setBusy('won');
    const { data, error } = await (supabase as unknown as SupabaseClient<any>).rpc('start_client_project', { p_lead: s.id }); // eslint-disable-line @typescript-eslint/no-explicit-any
    setBusy(null);
    if (error) { toast({ title: error.message, tone: 'danger' }); return; }
    toast({ title: 'Signed. Their project is ready.', tone: 'celebrate' });
    navigate(`/projects/${data}?new=1`);
  };
  if (!midnight) {
    const button = (status: 'no_show' | 'completed', label: string) => {
      const on = meeting?.status === status;
      return (
        <Button size="lg" variant={on ? 'primary' : 'glass'} aria-pressed={on} disabled={!can || !!busy} loading={busy === status}
          icon={on ? <Check className="size-4" strokeWidth={3} /> : undefined} onClick={() => void set(status)}>
          {label}
        </Button>
      );
    };
    return (
      <div className="sticky bottom-[calc(max(12px,env(safe-area-inset-bottom))+76px)] z-10 mt-6 lg:bottom-5">
        <Panel strong className="flex flex-wrap items-center gap-x-6 gap-y-3 !p-4 shadow-[var(--shadow-lift)]">
          <div className="min-w-[240px] flex-1">
            <h3 className="text-[15px] font-bold">After the call</h3>
            <p className="text-2 mt-0.5 text-[13px]">
              {!meeting ? 'No-show and Held open once an admin books the meeting.' : !can ? 'No-show and Held open at call time.' : 'Log how it went: it shows on Meetings like every other call.'}
              {s.stage === 'won' && existing ? ' They signed: their project is ready.' : ' Hold Won when they sign: it makes their project with you, the project manager who made the sample and the admins, then opens it.'}
            </p>
          </div>
          <div className="grid w-full grid-cols-3 gap-2 sm:w-auto sm:grid-cols-[minmax(116px,auto)_minmax(116px,auto)_190px]">
            {button('no_show', 'No-show')}
            {button('completed', 'Held')}
            {s.stage === 'won' && existing ? (
              <Link to={`/projects/${existing}`} className="inline-flex h-12 items-center justify-center rounded-2xl bg-ok px-5 text-[15px] font-semibold text-white hover:brightness-105">Their project</Link>
            ) : (
              <HoldButton onDone={() => void won()} busy={busy === 'won'} holding="Keep holding…" fill="rgba(255,255,255,.3)"
                buttonClassName="!h-12 !rounded-2xl !bg-ok !text-white !text-[15px]">Hold · Won</HoldButton>
            )}
          </div>
        </Panel>
      </div>
    );
  }
  const pill = (status: 'no_show' | 'completed', label: string) => {
    const on = meeting?.status === status;
    return (
      <button type="button" aria-pressed={on} disabled={!can || !!busy} onClick={() => void set(status)}
        className={clsx('m-press flex h-[52px] items-center justify-center gap-1.5 rounded-full text-[14px] font-extrabold disabled:opacity-45', on ? 'bg-white text-[#0b0b10]' : 'bg-[#1c1c21] text-white')}>
        {on && <Check className="size-4" strokeWidth={3} />}{busy === status ? 'Saving…' : label}
      </button>
    );
  };
  return (
    <div className="sticky bottom-[calc(env(safe-area-inset-bottom)+82px)] z-10 -mx-4 mt-5 bg-gradient-to-t from-black from-75% to-transparent px-4 pb-2 pt-6">
      <div className="mx-1 mb-2 flex items-baseline justify-between gap-3 text-[12px] font-extrabold text-[#9a9aa3]">
        <span>After the call</span>
        <span className="truncate font-semibold">{!meeting ? 'an admin books the meeting first' : !can ? 'No-show and Held open at call time' : 'hold Won when they sign'}</span>
      </div>
      <div className="grid grid-cols-[1fr_1fr_1.3fr] gap-1.5">
        {pill('no_show', 'No-show')}
        {pill('completed', 'Held')}
        {s.stage === 'won' && existing ? (
          <Link to={`/projects/${existing}`} className="m-press flex h-[52px] items-center justify-center rounded-full bg-mint text-[15px] font-extrabold text-[#04140d]">Their project</Link>
        ) : (
          <HoldButton onDone={() => void won()} busy={busy === 'won'} holding="Hold…" fill="rgba(4,20,13,.22)"
            buttonClassName="!h-[52px] !rounded-[26px] !bg-mint !text-[#04140d] !text-[15px]">Won</HoldButton>
        )}
      </div>
    </div>
  );
}
