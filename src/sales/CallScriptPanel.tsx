import { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import clsx from 'clsx';
import { Check, CheckCircle2, Clock, Mail, ScrollText } from 'lucide-react';
import { useQueryClient } from '@tanstack/react-query';
import { useAuth } from '@/app/auth';
import { useSettings } from '@/data/common';
import {
  EMAIL_RE, captureLeadEmail, chipLabel, fill, leadLocalTime, resolveScript, tokenValues, useCallScripts, type Piece,
} from '@/data/scripts';
import type { Lead } from '@/lib/types';
import { Button } from '@/ui/kit';
import { useToast } from '@/ui/toast';
import { buildOutreach } from './outreach';

/**
 * The call script for the lead on screen, right under the Call button: the opener first, then the
 * front desk, objections, voicemail and close, with the lead's details filled in. A gap shows as a
 * red [missing: …] chip so it's never read out as a blank. "Got the email" saves the address
 * caught on the call without leaving the card.
 */
export function CallScriptPanel({ lead, sheetName, openSignal, onLeadUpdated }: {
  lead: Lead;
  sheetName?: string | null;
  /** Goes up each time the rep presses Call: the panel scrolls into view and opens the Opener. */
  openSignal?: number;
  onLeadUpdated?: (lead: Lead) => void;
}) {
  const { profile } = useAuth();
  const settings = useSettings();
  const scripts = useCallScripts();
  const [active, setActive] = useState('opener');
  const box = useRef<HTMLElement>(null);
  const [now, setNow] = useState(() => new Date());
  useEffect(() => { const t = window.setInterval(() => setNow(new Date()), 30_000); return () => window.clearInterval(t); }, []);
  useEffect(() => { setActive('opener'); }, [lead.id]);
  useEffect(() => {
    if (!openSignal) return;
    setActive('opener');
    box.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }, [openSignal]);

  const callOpener = useMemo(() => buildOutreach({
    lead, repName: profile?.full_name ?? '', repTitle: profile?.title, company: settings.data?.company_name ?? 'NUUKE',
    pitch: settings.data?.company_pitch, website: settings.data?.company_website, bookingLink: settings.data?.booking_link,
  }).call.opener, [lead, profile, settings.data]);
  const resolved = useMemo(() => resolveScript(lead, scripts.data ?? [], sheetName), [lead, scripts.data, sheetName]);
  const values = useMemo(() => tokenValues({
    lead, repName: profile?.full_name, repNumber: (profile as { callback_number?: string | null } | null)?.callback_number, callOpener,
  }), [lead, profile, callOpener]);
  const section = resolved.sections.find((s) => s.key === active) ?? resolved.sections[0];
  const local = leadLocalTime(lead, now);

  return (
    <section ref={box} aria-label="Call script"
      className="scroll-mt-28 rounded-[24px] bg-[linear-gradient(135deg,rgba(124,92,255,.13),rgba(90,184,255,.08))] p-4 ring-1 ring-iris/25">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <span className="grid size-8 shrink-0 place-items-center rounded-xl bg-iris/15 text-iris"><ScrollText className="size-4" /></span>
        <div className="min-w-0 flex-1">
          <div className="text-[14.5px] font-extrabold leading-tight">Call script</div>
          <div className="text-3 truncate text-[12px]">{scripts.isLoading ? 'Loading…' : resolved.source}{resolved.openerFromLead ? ' · opener written for this lead' : ''}</div>
        </div>
        {local && (
          <span title={`Their time zone: ${local.label}`}
            className={clsx('inline-flex shrink-0 items-center gap-1.5 rounded-full px-2.5 py-1 text-[12px] font-bold',
              local.open ? 'bg-ok/15 text-ok' : 'bg-warn/15 text-warn')}>
            <Clock className="size-3.5" />{local.time} {local.label}{local.open ? '' : ' · after hours'}
          </span>
        )}
      </div>

      <div className="mt-3 flex flex-wrap gap-1.5" role="tablist" aria-label="Script sections">
        {resolved.sections.map((s) => (
          <button key={s.key} type="button" role="tab" aria-selected={section?.key === s.key} onClick={() => setActive(s.key)}
            className={clsx('h-8 rounded-full px-3 text-[13px] font-bold',
              section?.key === s.key ? 'bg-iris text-white shadow-[0_6px_18px_-8px_rgba(124,92,255,.9)]' : 'bg-[var(--glass-strong)] text-2 hover:text-[color:var(--text)]')}>
            {chipLabel(s)}
          </button>
        ))}
      </div>

      {section && (
        <div className="mt-3 max-h-[230px] overflow-y-auto overscroll-contain rounded-[18px] bg-[var(--glass-strong)] p-3.5" role="tabpanel">
          {section.label && chipLabel(section) !== section.label && <div className="text-3 mb-1.5 text-[11px] font-bold uppercase tracking-[0.12em]">{section.label}</div>}
          <ScriptLines body={section.body} values={values} />
        </div>
      )}

      <GotEmail key={lead.id} lead={lead} onSaved={onLeadUpdated} />
    </section>
  );
}

/** One paragraph per line; in "question → answer" lines the question is bold. */
export function ScriptLines({ body, values }: { body: string; values: Record<string, string | null> }) {
  return (
    <div className="space-y-2 text-[15px] font-medium leading-relaxed">
      {body.split('\n').filter((l) => l.trim()).map((line, i) => {
        const at = line.indexOf('→');
        if (at > 0) {
          return (
            <p key={i}>
              <b className="font-extrabold"><Pieces pieces={fill(line.slice(0, at).trim(), values)} /></b>
              <span className="mx-1.5 text-iris">→</span>
              <Pieces pieces={fill(line.slice(at + 1).trim(), values)} />
            </p>
          );
        }
        return <p key={i}><Pieces pieces={fill(line, values)} /></p>;
      })}
    </div>
  );
}

function Pieces({ pieces }: { pieces: Piece[] }) {
  return (
    <>
      {pieces.map((p, i) => ('missing' in p
        ? <span key={i} className="mx-0.5 inline-block rounded-md bg-bad/15 px-1.5 text-[13px] font-extrabold text-bad ring-1 ring-bad/30" title="Not on this lead: don't read it out">[missing: {p.missing}]</span>
        : <span key={i}>{p.text}</span>))}
    </>
  );
}

/** Type the email they gave you and save it, right on the card. */
function GotEmail({ lead, onSaved }: { lead: Lead; onSaved?: (lead: Lead) => void }) {
  const toast = useToast();
  const qc = useQueryClient();
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const save = async () => {
    const v = email.trim();
    if (!EMAIL_RE.test(v)) { setError('That email doesn\'t look right. Check it letter by letter.'); return; }
    setBusy(true); setError(null);
    try {
      const updated = await captureLeadEmail(lead.id, v);
      setSaved(v.toLowerCase()); setEmail('');
      onSaved?.({ ...lead, ...updated });
      void qc.invalidateQueries({ queryKey: ['lead-history', lead.id] });
      toast({ title: 'Email saved', body: `${v.toLowerCase()} · Isaiah has been told. Log the call and press Done as usual.`, tone: 'success' });
    } catch (e) {
      setError((e as Error).message);
    } finally { setBusy(false); }
  };
  return (
    <div className="mt-3 rounded-[18px] bg-[var(--glass-strong)] p-3">
      <div className="mb-1.5 flex items-center gap-2 text-[12.5px] font-extrabold">
        <Mail className="size-4 text-iris" />Got the email
        <AnimatePresence>
          {saved && (
            <motion.span initial={{ scale: 0.6, opacity: 0 }} animate={{ scale: 1, opacity: 1 }}
              className="ml-auto inline-flex min-w-0 items-center gap-1 truncate rounded-full bg-ok/15 px-2 py-0.5 text-[12px] font-bold text-ok">
              <CheckCircle2 className="size-3.5 shrink-0" /><span className="truncate">{saved}</span>
            </motion.span>
          )}
        </AnimatePresence>
      </div>
      <form className="flex gap-2" noValidate onSubmit={(e) => { e.preventDefault(); void save(); }}>
        <input type="email" inputMode="email" autoComplete="off" spellCheck={false} value={email} placeholder="name@practice.com"
          onChange={(e) => { setEmail(e.target.value); setError(null); }}
          onKeyDown={(e) => { if (e.key === 'Escape') (e.target as HTMLInputElement).blur(); }}
          aria-label="Email they gave you" aria-invalid={!!error}
          className={clsx('field h-10 min-w-0 flex-1 !text-[14px]', error && '!border-bad')} />
        <Button type="submit" size="md" variant={saved ? 'success' : 'iris'} loading={busy} disabled={!email.trim()} icon={<Check className="size-4" />}>Save</Button>
      </form>
      {error && <p className="mt-1.5 text-[12.5px] font-semibold text-bad">{error}</p>}
    </div>
  );
}
