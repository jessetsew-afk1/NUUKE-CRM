/**
 * Pay & attendance in Midnight: the estimate big, how it adds up on a white card, today's
 * shift in three tiles, and the period as a grid of coloured days you can tap for the details.
 */
import { useMemo, useState } from 'react';
import { addMonths, format, getISODay, parseISO } from 'date-fns';
import { motion } from 'framer-motion';
import clsx from 'clsx';
import { ChevronDown } from 'lucide-react';
import { useAuth } from '@/app/auth';
import { useAttendance, useLiveClock } from '@/app/attendance';
import { usePayroll } from '@/data/pay';
import { useSettings } from '@/data/common';
import type { Payroll, PayrollDay, Settings } from '@/lib/types';
import { localISO, payPeriod, time, usd } from '@/lib/format';
import { Skeleton } from '@/ui/kit';
import { SectionTitle } from '@/m/ui';
import { PaperSheet } from '@/m/sheet';

const ST: Record<PayrollDay['status'], { label: string; bg: string; ink: string }> = {
  present: { label: 'On time', bg: '#34d3a0', ink: '#04140d' },
  short: { label: 'Short day', bg: '#ffd54a', ink: '#1a1400' },
  half: { label: 'Half day', bg: '#ff9f0a', ink: '#1a0f00' },
  late_absent: { label: 'Too late', bg: '#ff453a', ink: '#ffffff' },
  absent: { label: 'Absent', bg: '#6b1f1a', ink: '#ffb4ad' },
  paid_leave: { label: 'Paid leave', bg: '#7c5cff', ink: '#ffffff' },
  unpaid_leave: { label: 'Unpaid leave', bg: '#3a3a42', ink: '#c9c9d1' },
  holiday: { label: 'Holiday', bg: '#4fb4ff', ink: '#04121f' },
  off: { label: 'Day off', bg: '#1c1c21', ink: '#6e6e76' },
  extra: { label: 'Extra day', bg: '#a8f0d6', ink: '#04140d' },
  pending: { label: 'Coming up', bg: 'transparent', ink: '#6e6e76' },
  untracked: { label: 'Before go-live', bg: '#121215', ink: '#6e6e76' },
};
const num = (n: number) => Math.round(n).toLocaleString('en-US');

function periods(n = 6) {
  const cur = payPeriod(localISO());
  return Array.from({ length: n }, (_, i) => {
    const start = format(addMonths(parseISO(cur.start), -i), 'yyyy-MM-dd');
    const end = format(addMonths(parseISO(cur.end), -i), 'yyyy-MM-dd');
    return { start, end, label: `${format(parseISO(start), 'd MMM')} → ${format(parseISO(end), 'd MMM')}`, current: i === 0 };
  });
}

export default function MidnightPay() {
  const { profile } = useAuth();
  const list = useMemo(() => periods(), []);
  const [period, setPeriod] = useState(list[0].start);
  const [picking, setPicking] = useState(false);
  const pay = usePayroll(profile?.id, period);
  const cur = list.find((p) => p.start === period) ?? list[0];
  return (
    <div className="mx-auto max-w-[640px] pb-6">
      {/* As in the design: no page title, the pay period top right. The big number says what this is. */}
      <div className="mb-5 mt-1 flex items-center justify-end gap-3 px-1">
        <h1 className="sr-only">Pay</h1>
        <button type="button" onClick={() => setPicking(true)} aria-label={`Pay period ${cur.label}. Change`}
          className="m-press relative flex h-9 items-center gap-1 rounded-full bg-[var(--glass)] px-3.5 text-[13px] font-bold text-[#c9c9d1] after:absolute after:inset-x-0 after:-inset-y-1 after:content-['']">{cur.label}<ChevronDown className="size-3.5" /></button>
      </div>
      {pay.isLoading ? <div className="grid gap-2"><Skeleton className="h-24 rounded-[24px]" /><Skeleton className="h-40 rounded-[26px]" /><Skeleton className="h-72 rounded-[26px]" /></div>
        : !pay.data ? <p className="glass rounded-[26px] px-5 py-8 text-center"><b>No pay set up yet.</b> <span className="text-2">Once your admin adds your salary and shift, your pay and attendance show up here.</span></p>
          : <View p={pay.data} current={cur.current} />}
      <PaperSheet open={picking} onClose={() => setPicking(false)} label="Pay period">
        <h2 className="m-display mb-3 text-[26px] tracking-[-0.035em]">Pay period</h2>
        <div className="grid gap-1.5">
          {list.map((p) => (
            <button key={p.start} type="button" onClick={() => { setPeriod(p.start); setPicking(false); }}
              className={clsx('m-press flex h-14 items-center justify-between rounded-[20px] px-4 text-left text-[16px] font-bold', p.start === period ? 'bg-[#0b0b10] text-white' : 'bg-[#f4f4f7]')}>
              {p.label}<span className={clsx('text-[13px] font-semibold', p.start === period ? 'text-white/70' : 'text-[#6e6e76]')}>{p.current ? 'Now' : format(parseISO(p.end), 'yyyy')}</span>
            </button>
          ))}
        </div>
      </PaperSheet>
    </div>
  );
}

function View({ p, current }: { p: Payroll; current: boolean }) {
  const { tracksAttendance } = useAuth();
  const { state, fetchedAt } = useAttendance();
  const live = useLiveClock(state, fetchedAt);
  const settings = useSettings().data;
  const [how, setHow] = useState(false);
  const [open, setOpen] = useState<PayrollDay | null>(null);
  const today = localISO();
  const days = p.days ?? [];
  const left = days.filter((d) => d.date > today && !['off', 'holiday'].includes(d.status)).length;
  const below = p.sales?.tier === 'below' ? p.after_attendance_pkr * (1 - p.sales.salary_factor) : 0;
  const cut = Math.min(1, (p.deduction_pkr + below) / Math.max(1, p.monthly_salary_pkr));
  const byDate = new Map(days.map((d) => [d.date, d]));
  const all: string[] = [];
  for (let d = parseISO(p.period_start); d <= parseISO(p.period_end); d = new Date(d.getTime() + 86_400_000)) all.push(format(d, 'yyyy-MM-dd'));
  const lead = getISODay(parseISO(p.period_start)) - 1;
  const legend = (['present', 'short', 'half', 'late_absent', 'absent', 'paid_leave', 'unpaid_leave', 'holiday', 'extra'] as const).filter((k) => p.counts[k]);
  const late = state?.late_minutes ?? 0;

  return (
    <>
      <p className="m-word mx-1 font-bold text-[#9a9aa3]">{p.released_at ? 'Released payslip' : current ? 'Estimated so far' : 'Estimated'}</p>
      <h2 className="m-word m-display tabular mx-1 text-[56px] tracking-[-0.05em]" style={{ animationDelay: '.06s' }}>
        <span className="mr-1.5 font-sans text-[24px] font-extrabold tracking-normal text-[#9a9aa3]">PKR</span>{num(p.net_pkr)}
      </h2>
      <p className="m-word mx-1 mb-[18px] mt-2 text-[14px] text-[#9a9aa3]" style={{ animationDelay: '.12s' }}>
        {p.released_at ? `Paid on ${format(parseISO(p.pay_day), 'd MMM')}` : `Paid on ${format(parseISO(p.pay_day), 'd MMM')}${current && left ? ` · ${left} working day${left === 1 ? '' : 's'} left` : ''}`}
      </p>

      <div className="m-rise m-paper rounded-[26px] bg-white p-4" style={{ animationDelay: '.1s' }}>
        <Line k="Monthly salary" v={num(p.monthly_salary_pkr)} />
        <Line k={<>Attendance <span className="font-semibold text-[#6e6e76]">· {p.deduction_days === 0.5 ? '½' : p.deduction_days} day{p.deduction_days > 1 ? 's' : ''} × {num(p.daily_rate_pkr)}</span></>}
          v={p.deduction_pkr ? `−${num(p.deduction_pkr)}` : '0'} bad={p.deduction_pkr > 0} />
        {p.sales?.tier === 'below' && <Line k={`Below target · paid ${Math.round(p.sales.salary_factor * 100)}%`} v={`−${num(below)}`} bad />}
        {p.sales && p.sales.commission_pkr > 0 && <Line k={`Commission · ${usd(p.sales.commission_usd)}`} v={`+${num(p.sales.commission_pkr)}`} good />}
        <div className="mt-3.5 flex h-2.5 overflow-hidden rounded-full bg-[#f0f0f3]">
          <motion.span className="h-full rounded-full bg-[#0b0b10]" initial={{ width: 0 }} animate={{ width: `${(1 - cut) * 100}%` }} transition={{ type: 'spring', stiffness: 70, damping: 18, delay: 0.2 }} />
          <motion.span className="h-full bg-bad" initial={{ width: 0 }} animate={{ width: `${cut * 100}%` }} transition={{ type: 'spring', stiffness: 70, damping: 18, delay: 0.35 }} />
        </div>
        <div className="mt-3 flex items-baseline justify-between border-t border-[#ececf0] pt-3 text-[16px] font-extrabold"><span>Net pay</span><span className="tabular">{num(p.net_pkr)}</span></div>
        <button type="button" onClick={() => setHow(true)} className="m-press mt-3.5 h-11 w-full rounded-full bg-[#f2f2f5] text-[14px] font-bold">How your pay is worked out</button>
      </div>

      {p.sales && p.sales.target_usd > 0 && (
        <div className="m-rise mt-2 rounded-[24px] bg-[var(--glass)] p-4">
          <div className="flex justify-between text-[14px] font-bold"><span>Sales target</span><span className="text-2">{usd(p.sales.closed_usd)} of {usd(p.sales.target_usd)}</span></div>
          <div className="mt-2.5 h-2.5 overflow-hidden rounded-full bg-[var(--fill)]">
            <motion.div className="h-full rounded-full" style={{ background: p.sales.tier === 'commission' ? '#34d3a0' : p.sales.tier === 'below' ? '#ff9f0a' : '#7c5cff' }}
              initial={{ width: 0 }} animate={{ width: `${Math.min(100, (p.sales.closed_usd / p.sales.target_usd) * 100)}%` }} transition={{ duration: 0.9 }} />
          </div>
          <div className="text-2 mt-2 text-[12px] font-semibold">{p.sales.tier === 'commission' ? 'Target hit: commission on everything you closed.' : p.sales.tier === 'below' ? 'Below the low mark: part salary this period.' : 'Full salary. Hit the target for commission.'}</div>
        </div>
      )}

      {current && tracksAttendance && state && (
        <>
          <SectionTitle>Today</SectionTitle>
          <div className="m-rise grid grid-cols-3 gap-1.5" style={{ animationDelay: '.14s' }}>
            <Tile v={state.first_in ? format(new Date(state.first_in), 'h:mm') : '—'} s={state.first_in ? (late >= 15 ? `signed in · ${late} min late` : 'signed in · on time') : 'not signed in'} ink={state.first_in ? (late >= 15 ? '#ffbd5a' : '#34d3a0') : undefined} />
            <Tile v={`${Math.floor(live.worked / 3600)}:${String(Math.floor((live.worked % 3600) / 60)).padStart(2, '0')}`} s="worked" />
            <Tile v={<>{Math.round(live.breakUsed / 60)}<span className="text-[14px] text-[#6e6e76]">/{Math.round(state.break_allowance_seconds / 60)}</span></>} s="break min" ink={live.breakUsed > state.break_allowance_seconds ? '#ff8a82' : undefined} />
          </div>
        </>
      )}

      <SectionTitle right="Tap a day">Attendance</SectionTitle>
      <div className="m-rise rounded-[26px] bg-[var(--glass)] p-3.5" style={{ animationDelay: '.18s' }}>
        <div className="mb-1.5 grid grid-cols-7 gap-1.5 text-center text-[11px] font-bold text-[#6e6e76]">{['M', 'T', 'W', 'T', 'F', 'S', 'S'].map((d, i) => <span key={i}>{d}</span>)}</div>
        <div className="grid grid-cols-7 gap-1.5">
          {Array.from({ length: lead }, (_, i) => <span key={`p${i}`} />)}
          {all.map((iso, i) => {
            const d = byDate.get(iso);
            const isNow = iso === today;
            const future = iso > today;
            const s = d ? ST[d.status] : ST.pending;
            const tap = !!d && !future && d.status !== 'off' && d.status !== 'untracked';
            return (
              <button key={iso} type="button" disabled={!tap} onClick={() => d && setOpen(d)} aria-label={`${format(parseISO(iso), 'EEEE d MMMM')}: ${isNow ? 'Today' : s.label}`}
                className={clsx('m-pop m-press aspect-square rounded-[14px] text-[13px] font-extrabold [--press:0.92]', future && 'border-[1.5px] border-dashed border-[#2c2c33]', isNow && 'ring-2 ring-white ring-offset-2 ring-offset-[#121215]')}
                style={{ background: isNow && d?.status === 'pending' ? '#ffffff' : future ? 'transparent' : s.bg, color: isNow && d?.status === 'pending' ? '#0b0b10' : future ? '#6e6e76' : s.ink, animationDelay: `${Math.min(i, 40) * 0.012}s` }}>
                {format(parseISO(iso), 'd')}
              </button>
            );
          })}
        </div>
        {legend.length > 0 && (
          <div className="mt-3.5 flex flex-wrap gap-x-3 gap-y-1.5">
            {legend.map((k) => <span key={k} className="flex items-center gap-1.5 text-[12px] font-semibold text-[#c4c4cc]"><span className="size-2.5 rounded-[4px]" style={{ background: ST[k].bg }} />{p.counts[k]} {ST[k].label.toLowerCase()}</span>)}
          </div>
        )}
      </div>

      <PaperSheet open={!!open} onClose={() => setOpen(null)} label="Day details">
        {open && <DaySheet d={open} rate={p.daily_rate_pkr} today={open.date === today} live={live} state={state} settings={settings} onClose={() => setOpen(null)} />}
      </PaperSheet>
      <PaperSheet open={how} onClose={() => setHow(false)} label="How your pay is worked out">
        <h2 className="m-display mb-3 text-[26px] tracking-[-0.035em]">How pay works</h2>
        {settings && [
          ['present', `Up to ${settings.grace_minutes} min late`, 'Nothing off'],
          ['short', `${settings.grace_minutes}–${settings.short_day_max_minutes} min late`, `First ${settings.free_short_days === 1 ? 'one warns' : `${settings.free_short_days} warn`}, then 1 day`],
          ['half', `Up to ${settings.half_day_max_minutes} min late`, `First ${settings.reduced_half_days === 1 ? 'one' : settings.reduced_half_days} ½ day, then 1 day`],
          ['late_absent', `Over ${settings.half_day_max_minutes} min late`, '1 day'],
          ['absent', 'No sign-in, no leave', '1 day'],
          ['paid_leave', 'Approved leave, holidays', 'Paid in full'],
        ].map(([k, a, b]) => (
          <div key={k} className="flex items-center gap-3 border-b border-[#f0f0f3] py-2.5">
            <span className="size-3 shrink-0 rounded-[4px]" style={{ background: ST[k as PayrollDay['status']].bg }} />
            <span className="flex-1 font-bold">{ST[k as PayrollDay['status']].label}</span>
            <span className="text-right text-[13px] text-[#6e6e76]">{a} · {b}</span>
          </div>
        ))}
        <p className="mt-3 text-[13px] leading-relaxed text-[#6e6e76]">
          {`Lateness is judged at your first sign-in. A day's pay is your salary ÷ ${p.scheduled_days} scheduled days this period = PKR ${num(p.daily_rate_pkr)}.`}
          {settings ? ` Your shift includes a ${settings.break_allowance_minutes}-minute break.` : ''}
        </p>
        <button type="button" onClick={() => setHow(false)} className="m-press mt-3.5 h-[54px] w-full rounded-full bg-[#0b0b10] text-[16px] font-bold text-white">Got it</button>
      </PaperSheet>
    </>
  );
}

function Line({ k, v, bad, good }: { k: React.ReactNode; v: string; bad?: boolean; good?: boolean }) {
  return <div className="mt-2.5 flex justify-between gap-3 font-bold first:mt-0"><span>{k}</span><span className={clsx('tabular shrink-0', bad && 'text-[#d92d20]', good && 'text-[#0b7a55]')}>{v}</span></div>;
}
function Tile({ v, s, ink }: { v: React.ReactNode; s: string; ink?: string }) {
  return (
    <div className="rounded-[20px] bg-[var(--glass)] px-3 py-3.5">
      <div className="m-display tabular text-[22px] tracking-[-0.03em]">{v}</div>
      <div className="mt-0.5 text-[12px] font-bold leading-tight" style={{ color: ink ?? '#9a9aa3' }}>{s}</div>
    </div>
  );
}

function DaySheet({ d, rate, today, live, state, settings, onClose }: {
  d: PayrollDay; rate: number; today: boolean; live: { worked: number; breakUsed: number }; state?: { break_allowance_seconds: number } | null;
  settings?: Settings; onClose: () => void;
}) {
  const s = today && d.status === 'pending' ? { label: 'Today', bg: '#0b0b10', ink: '#fff' } : ST[d.status];
  const rows: [string, string, string?][] = [];
  if (d.first_in) rows.push(['Signed in', time(d.first_in), d.late_minutes >= 15 ? '#b45309' : undefined]);
  if (d.last_out) rows.push(['Signed out', `${time(d.last_out)}${d.auto_signed_out ? ' · automatically' : ''}`]);
  if (d.late_minutes > 0) rows.push(['Late by', `${d.late_minutes} min`, '#c2410c']);
  if (today) {
    rows.push(['Worked so far', `${Math.floor(live.worked / 3600)} h ${Math.floor((live.worked % 3600) / 60)} m`]);
    if (state) rows.push(['Break used', `${Math.round(live.breakUsed / 60)} of ${Math.round(state.break_allowance_seconds / 60)} min`]);
  }
  rows.push(['Pay change', d.deduction_days ? `−${num(d.deduction_days * rate)} · ${d.deduction_days === 0.5 ? '½' : d.deduction_days} day` : d.status === 'short' ? 'None · warning' : 'None', d.deduction_days ? '#d92d20' : '#0b7a55']);
  const note = d.note || dayNote(d, settings);
  return (
    <>
      <div className="flex items-center gap-3">
        <span className="grid size-12 place-items-center rounded-[16px] font-display text-[20px] font-black" style={{ background: s.bg, color: s.ink }}>{format(parseISO(d.date), 'd')}</span>
        <span><span className="m-display block text-[24px] tracking-[-0.03em]">{s.label}</span><span className="block text-[14px] text-[#6e6e76]">{format(parseISO(d.date), 'EEEE d MMMM')}</span></span>
      </div>
      <div className="mt-4 overflow-hidden rounded-[20px] bg-[#f7f7f9]">
        {rows.map(([k, v, c]) => (
          <div key={k} className="flex justify-between border-b border-[#ececf0] px-4 py-3 text-[15px] last:border-b-0"><span className="text-[#6e6e76]">{k}</span><span className="font-extrabold" style={{ color: c ?? '#0b0b10' }}>{v}</span></div>
        ))}
      </div>
      {note && <p className="mx-1 mt-3 text-[13px] leading-relaxed text-[#6e6e76]">{note}</p>}
      <button type="button" onClick={onClose} className="m-press mt-3.5 h-[54px] w-full rounded-full bg-[#0b0b10] text-[16px] font-bold text-white">Done</button>
    </>
  );
}

/** What a day means for pay, in a sentence, when the day has no note of its own. */
function dayNote(d: PayrollDay, st?: Settings): string | null {
  const free = st?.free_short_days ?? 1;
  const halves = st?.reduced_half_days ?? 1;
  switch (d.status) {
    case 'present': return 'Signed in on time. Nothing taken off.';
    case 'paid_leave': case 'holiday': return 'Paid in full.';
    case 'short':
      if (d.deduction_days && free < 1) return 'A short day takes a day\u2019s pay.';
      if (d.deduction_days) return `You\u2019ve used this period\u2019s ${free === 1 ? 'warning' : `${free} warnings`}, so this short day takes a day\u2019s pay.`;
      return free === 1 ? 'Your first short day this period only warns you. The next one takes a day\u2019s pay.'
        : `Your first ${free} short days this period only warn you. After that, each one takes a day\u2019s pay.`;
    case 'half':
      if (d.deduction_days >= 1 && halves < 1) return 'A half day takes a full day\u2019s pay.';
      if (d.deduction_days >= 1) return `You\u2019ve had this period\u2019s ${halves === 1 ? 'half-price half day' : `${halves} half-price half days`}, so this one takes a full day.`;
      return halves === 1 ? 'Your first half day this period is paid at half. The next one takes a full day.'
        : `Your first ${halves} half days this period are paid at half. After that, each one takes a full day.`;
    case 'late_absent':
      return st ? `Signed in more than ${st.half_day_max_minutes} minutes late, so the day counts as missed and a day\u2019s pay is taken off.`
        : 'Signed in too late for the day to count, so a day\u2019s pay is taken off.';
    default: return null;
  }
}
