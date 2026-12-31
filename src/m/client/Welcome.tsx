/**
 * A client's first time in the app: their project dealt out as cards, a one-tap ask for
 * notifications, and a short checklist that ticks itself off with what's really there.
 * Shown once per device.
 */
import { useEffect, useState } from 'react';
import { format } from 'date-fns';
import clsx from 'clsx';
import { Bell } from 'lucide-react';
import { useAuth } from '@/app/auth';
import { latestVersions, teamOf, useFiles, usePosts, type ProjectWithTeam } from '@/data/projects';
import { useProjectFileUrls } from '@/data/work';
import { firstName } from '@/lib/format';
import { pushPermission, snoozePushReminder, turnOnPush } from '@/app/push';
import { Logo } from '@/shell/Logo';
import { Layer } from '@/m/sheet';
import { useReportFirstRun } from '@/m/Onboarding';
import { isMedia } from './media';

const KEY = 'nuuke-client-welcome';
export function useWelcome() {
  const { profile } = useAuth();
  const [show, setShow] = useState(() => { try { return localStorage.getItem(KEY) !== '1'; } catch { return false; } });
  return {
    show,
    done: () => {
      try { localStorage.setItem(KEY, '1'); } catch { /* private mode */ }
      // It just asked about notifications: the push reminder waits 12 hours before asking again.
      if (profile) snoozePushReminder(profile.id);
      setShow(false);
    },
  };
}

const GRADS = ['linear-gradient(160deg,#ffb36b,#ff5c8a 60%,#7c5cff)', 'linear-gradient(160deg,#9fd6ff,#3a5bd9)', 'linear-gradient(160deg,#34d3a0,#0c5a49)'];

export function Welcome({ project, onDone }: { project: ProjectWithTeam; onDone: () => void }) {
  const { profile } = useAuth();
  const files = useFiles(project.id);
  const posts = usePosts(project.id);
  const [step, setStep] = useState<'invite' | 'notify' | 'setup'>('invite');
  const [canAsk, setCanAsk] = useState(false);
  const [asking, setAsking] = useState(false);
  const [ticks, setTicks] = useState(0);
  useReportFirstRun(true);
  useEffect(() => { void pushPermission().then((p) => setCanAsk(p === 'prompt')).catch(() => {}); }, []);

  const groups = latestVersions(files.data ?? []);
  const media = groups.map((g) => g.latest).filter((f) => f.client_visible && isMedia(f.mime_type) && f.storage_path).slice(0, 3);
  const pending = groups.filter((g) => g.latest.review_status === 'pending' && g.latest.client_visible && !g.latest.from_client).length;
  const urls = useProjectFileUrls(media.map((f) => f.storage_path));
  const team = teamOf(project);
  const lead = team.find((m) => m.is_lead) ?? team[0];
  const next = (posts.data ?? []).find((p) => p.client_visible && p.scheduled_at && p.status !== 'posted' && Date.parse(p.scheduled_at) > Date.now());
  const client = project.client_name || project.name;

  useEffect(() => {
    if (step !== 'setup') return;
    setTicks(0);
    const t = window.setInterval(() => setTicks((n) => { if (n >= 4) { window.clearInterval(t); return n; } return n + 1; }), 700);
    return () => window.clearInterval(t);
  }, [step]);

  const cards = [
    ...[0, 1, 2].map((k) => ({ label: media[k]?.title ?? ['Your first clips', 'New work', 'Approved'][k], chip: media[k]?.review_status === 'approved' ? 'Approved' : media[k]?.review_status === 'pending' ? 'New' : '',
      url: media[k]?.storage_path ? urls.data?.get(media[k].storage_path!) : undefined, image: !!media[k]?.mime_type?.startsWith('image/'), bg: GRADS[k] })),
  ];
  const pos = [{ x: 22, y: 96, r: -9, w: 128, h: 214 }, { x: 134, y: 58, r: 4, w: 136, h: 228 }, { x: 250, y: 120, r: 11, w: 124, h: 206 }];
  const setup = [
    'Finding your project',
    `Loading ${groups.length} file${groups.length === 1 ? '' : 's'}${pending ? ` and ${pending} review${pending === 1 ? '' : 's'}` : ''}`,
    `Meeting your team of ${team.length}`,
    next ? 'Checking your next posts' : 'Checking what\u2019s next',
  ];
  const ready = ticks >= 4;
  const go = () => (canAsk ? setStep('notify') : setStep('setup'));

  return (
    <Layer open label="Welcome" z={79}>
      {step === 'invite' && (
        <div className="mx-auto flex min-h-full max-w-[480px] flex-col px-6" style={{ paddingBottom: 'calc(env(safe-area-inset-bottom) + 30px)' }}>
          <div aria-hidden className="relative -mx-6 h-[min(430px,52dvh)] shrink-0 overflow-hidden">
            <div className="absolute left-1/2 top-0 h-full w-[390px] -translate-x-1/2">
              {/* The cards are dealt in from below to where they lie, one after another, then bob gently out of step. */}
              {cards.map((c, k) => (
                <div key={k} className="m-deal absolute" style={{ left: pos[k].x, top: pos[k].y, rotate: `${pos[k].r}deg`, animationDelay: `${0.06 + k * 0.08}s` }}>
                  <div className="m-bob relative overflow-hidden rounded-[22px] shadow-[0_24px_50px_rgba(0,0,0,0.55)]" style={{ width: pos[k].w, height: pos[k].h, background: c.bg, animationDelay: `${-k * 1.1}s` }}>
                    {c.url && (c.image ? <img src={c.url} alt="" className="absolute inset-0 size-full object-cover" /> : <video src={`${c.url}#t=0.5`} muted playsInline preload="metadata" className="absolute inset-0 size-full object-cover" />)}
                    {c.url && c.chip && <span className="absolute inset-x-0 top-0 h-16 bg-gradient-to-b from-black/35 to-transparent" />}
                    {c.chip && <span className={clsx('absolute left-3 top-3 flex h-[22px] items-center rounded-full px-2 text-[11px] font-extrabold', c.chip === 'Approved' ? 'bg-mint text-[#04140d]' : 'bg-white text-[#0b0b10]')}>{c.chip}</span>}
                    <span className="absolute inset-x-3 bottom-3 text-[13px] font-extrabold leading-tight text-white drop-shadow">{c.label}</span>
                  </div>
                </div>
              ))}
              <div className="m-deal absolute left-[60px] top-[300px] -rotate-3" style={{ animationDelay: '.3s' }}>
                <div className="m-bob w-[170px] rounded-[22px] bg-white p-3 text-[13px] font-extrabold leading-tight text-[#0b0b10] shadow-[0_24px_50px_rgba(0,0,0,0.55)]" style={{ animationDelay: '-3.3s' }}>
                  {pending ? `${firstName(lead?.profile?.full_name) || 'The team'}: ${pending} new ${pending === 1 ? 'thing is' : 'things are'} ready for you` : `Your team of ${team.length} is on it`}
                </div>
              </div>
              <div className="m-deal absolute left-[236px] top-[316px] rotate-6" style={{ animationDelay: '.38s' }}>
                <div className="m-bob w-[118px] rounded-[22px] bg-iris p-3 text-[13px] font-extrabold leading-tight text-white shadow-[0_24px_50px_rgba(0,0,0,0.55)]" style={{ animationDelay: '-4.4s' }}>
                  {next ? `Posting ${format(new Date(next.scheduled_at!), 'EEE h a')}` : project.name}
                </div>
              </div>
            </div>
            <div className="absolute inset-x-0 bottom-0 h-[140px] bg-gradient-to-b from-transparent to-black" />
          </div>
          <div className="m-word flex items-center gap-2.5" style={{ animationDelay: '.5s' }}>
            <span className="grid size-[34px] place-items-center rounded-full font-display text-[14px] font-black text-[#1a1a1f]" style={{ background: project.color }}>{client.slice(0, 1).toUpperCase()}</span>
            <span className="truncate font-extrabold">{client}</span><span className="text-[#6e6e76]">×</span><Logo className="!h-[14px]" />
          </div>
          <h1 className="m-word m-display mt-4 text-[44px] leading-[0.98] tracking-[-0.05em]" style={{ animationDelay: '.58s' }}>Your project lives here.</h1>
          <p className="m-word mt-2 text-[16px] leading-relaxed text-[#9a9aa3]" style={{ animationDelay: '.64s' }}>See every piece as it's made, approve with a swipe, and talk to your team in one place.</p>
          <div className="min-h-6 flex-1" />
          <button type="button" onClick={go} className="m-press m-rise h-[58px] w-full rounded-[29px] bg-white text-[17px] font-bold text-[#0b0b10]" style={{ animationDelay: '.72s' }}>
            Continue as {firstName(profile?.full_name) || 'me'}
          </button>
          {lead?.profile && <p className="m-rise mt-3 text-center text-[13px] text-[#6e6e76]" style={{ animationDelay: '.76s' }}>{firstName(lead.profile.full_name)} from NUUKE leads your project</p>}
        </div>
      )}

      {step === 'notify' && (
        <div className="mx-auto flex min-h-full max-w-[480px] flex-col items-center px-6 text-center" style={{ paddingTop: 'calc(env(safe-area-inset-top) + 24px)', paddingBottom: 'calc(env(safe-area-inset-bottom) + 30px)' }}>
          <div className="flex flex-1 flex-col items-center justify-center">
            <div className="m-pop grid size-[132px] place-items-center rounded-full shadow-[0_30px_70px_rgba(124,92,255,0.45)]" style={{ background: 'radial-gradient(circle at 35% 30%, #b8a6ff, #7c5cff 60%, #3d24b3)' }}>
              <Bell className="m-ring size-14 text-white" strokeWidth={2} />
            </div>
            <h1 className="m-word m-display mt-8 text-[36px] leading-[1.02]" style={{ animationDelay: '.1s' }}>Know when there's something to see</h1>
            <p className="m-word mt-2 text-[16px] leading-relaxed text-[#9a9aa3]" style={{ animationDelay: '.16s' }}>We ping you for work to review, messages from your team, changes to your plan, reminders for what’s yours to do and new invoices.</p>
            <div className="m-rise mt-6 flex w-full items-center gap-3 rounded-[20px] bg-[#121215] px-3.5 py-3 text-left" style={{ animationDelay: '.24s' }}>
              <span className="grid size-[38px] shrink-0 place-items-center rounded-[10px] border border-[#2c2c33] bg-black"><Logo markOnly className="!size-6" /></span>
              <span className="min-w-0 flex-1">
                <span className="flex justify-between text-[13px] font-extrabold"><span>NUUKE</span><span className="font-semibold text-[#6e6e76]">now</span></span>
                <span className="block truncate text-[14px] text-[#d4d4da]">{pending ? `${pending} new ${pending === 1 ? 'thing is' : 'things are'} ready for you to review` : 'Your team sent you a message'}</span>
              </span>
            </div>
          </div>
          <button type="button" disabled={asking} onClick={async () => { setAsking(true); try { await turnOnPush(); } catch { /* they can turn it on later */ } setAsking(false); setStep('setup'); }}
            className="m-press h-[58px] w-full rounded-[29px] bg-white text-[17px] font-bold text-[#0b0b10] disabled:opacity-60">{asking ? 'Asking…' : 'Turn on notifications'}</button>
          <button type="button" onClick={() => setStep('setup')} className="m-press mt-2 h-[50px] w-full rounded-full text-[15px] font-bold text-[#9a9aa3]">Not now</button>
        </div>
      )}

      {step === 'setup' && (
        <div className="mx-auto flex min-h-full max-w-[480px] flex-col px-6" style={{ paddingTop: 'calc(env(safe-area-inset-top) + min(100px, 12dvh))', paddingBottom: 'calc(env(safe-area-inset-bottom) + 30px)' }}>
          <p className="m-word font-extrabold text-[#b8a6ff]">{ready ? 'All set' : 'One moment'}</p>
          <h1 key={String(ready)} className="m-word m-display mt-2.5 text-[44px] leading-[0.98] tracking-[-0.05em]" style={{ animationDelay: '.06s' }}>
            {ready ? `You're in, ${firstName(profile?.full_name) || 'welcome'}.` : 'Setting up your space…'}
          </h1>
          <div className="mt-8 grid gap-2">
            {setup.map((l, i) => {
              const ok = ticks > i, busy = ticks === i;
              return (
                <div key={l} className={clsx('m-rise flex items-center gap-3.5 rounded-[22px] p-4 transition-colors duration-500', ok ? 'bg-white text-[#0b0b10]' : busy ? 'bg-[#121215] text-white' : 'bg-[#121215] text-[#6e6e76]')}
                  style={{ animationDelay: `${i * 0.06}s` }}>
                  <span className={clsx('grid size-[30px] shrink-0 place-items-center rounded-full transition-colors', ok ? 'bg-mint' : 'bg-[#1c1c21]')}>
                    {busy && <span aria-hidden className="size-3.5 animate-spin rounded-full border-[2.5px] border-[#3a3a42] border-t-[#b8a6ff]" />}
                    {ok && <svg className="m-pop" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#04140d" strokeWidth="3.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>}
                  </span>
                  <span className="text-[16px] font-bold">{l}</span>
                </div>
              );
            })}
          </div>
          <div className="min-h-6 flex-1" />
          <button type="button" disabled={!ready} onClick={onDone}
            className={clsx('m-press h-[58px] w-full rounded-[29px] text-[17px] font-bold transition-colors duration-300', ready ? 'bg-white text-[#0b0b10]' : 'bg-[#1c1c21] text-[#6e6e76]')}>Open my project</button>
        </div>
      )}
    </Layer>
  );
}
