/**
 * They said yes but haven't answered our questions. Whoever makes it decides: there's enough to start, wait for the
 * answers (the clock stops), or ask again with one email in the same thread.
 */
import { useState } from 'react';
import clsx from 'clsx';
import { Hammer, Hourglass, Send } from 'lucide-react';
import type { EmailMessage } from '@/data/emailOutreach';
import { ago, dateTime, firstName } from '@/lib/format';
import { useToast } from '@/ui/toast';
import { Textarea } from '@/ui/kit';
import { HoldButton } from '@/m/ui';
import { deptOf, offerOf, useNudges, useSampleActions, type Department, type Sample } from './data';

/** Asked when our first questions never went out, or can't be found in the thread. */
const ASK: Record<Department, string[]> = {
  books: ["What's the title, or your working title?", 'What is the book about, in two or three lines?', "Any covers you love, or anything you don't want on yours?"],
  marketing: ['Where should viewers go at the end of each clip: your booking page, your phone number or your website?', 'Which platform matters most: Instagram, TikTok or YouTube Shorts?', "Any part of the video you'd rather we skip?"],
  build: ['Who is it for, in one line?', "What's the one thing someone must be able to do on day one?", 'Any apps or websites you like the look of?'],
};
const THING = { free_cover: 'your cover', free_read: 'your free read', free_clips: 'your clips', free_prototype: 'this' };
const callName = (n: string) => { const f = firstName(n.trim()); return !f || /^there$/i.test(f) ? '' : /^dr\.?$/i.test(f) ? `Dr. ${n.trim().split(/\s+/).pop()}` : f; };

export function Answers({ s, thread }: { s: Sample; thread: EmailMessage[] }) {
  const act = useSampleActions();
  const nudges = useNudges(s.id);
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState('');
  const asked = thread.filter((m) => m.direction === 'out' && m.kind === 'reply' && !m.ext_id.startsWith('draft:'));
  const found = (asked[0]?.body ?? '').split(/\n+/).map((x) => x.trim()).filter((x) => x.endsWith('?'));
  const questions = found.length ? found : ASK[deptOf(s)];
  const last = asked[asked.length - 1];
  const hi = callName(s.name);
  const first = hi || 'them';
  const [text, setText] = useState<string | null>(null);
  const body = text ?? `Hi${hi ? ` ${hi}` : ''},\n\n${last ? `Just checking you saw my questions. I'd like to get ${THING[offerOf(s)]} started, and short answers are fine:` : 'Great, happy to. A couple of quick questions so it fits:'}\n\n${questions.join('\n\n')}\n\n${last ? "If you'd rather I just pick, tell me and I'll get going." : "Once I have these, I'll tell you exactly when it'll be with you."}`;
  const sent = nudges.data ?? [];
  const going = sent[0]?.status === 'sending';
  const failed = sent[0]?.status === 'failed' ? sent[0] : null;
  const times = sent.filter((n) => n.status !== 'failed').length;
  const run = async (k: string, fn: () => Promise<unknown>, ok: string) => {
    setBusy(k);
    try { await fn(); toast({ title: ok, tone: 'success' }); setOpen(false); }
    catch (e) { toast({ title: (e as Error).message, tone: 'danger' }); }
    finally { setBusy(''); }
  };
  return (
    <div className="m-rise glass mt-4 rounded-[24px] p-4">
      <div className="text-[17px] font-extrabold leading-tight">{s.waiting_since ? `Waiting for ${hi ? `${hi}'s` : 'their'} answers` : 'No answers yet'}</div>
      <p className="text-2 mt-1 text-[14px] leading-snug">
        {going ? 'Asking them again now. It leaves in a few minutes.'
          : last ? `We asked ${times ? `${times + 1} times, last ` : ''}on ${dateTime(last.at)} (${ago(last.at)}).${s.waiting_since ? ' The clock is stopped until they answer.' : ''}`
            : 'We never sent them our questions.'}
        {!s.waiting_since && ' Do you have enough to make it?'}
      </p>
      {failed && <p role="alert" className="mt-2 text-[13px] font-semibold text-bad">{`The last one didn't go: ${failed.problem}`}</p>}
      <ul className="mt-3 grid gap-1 text-[14px] leading-snug">{questions.map((q) => <li key={q} className="flex gap-2"><span aria-hidden className="text-2">•</span><span>{q}</span></li>)}</ul>
      <div className="mt-4 grid gap-1.5 sm:grid-cols-3">
        <Choice icon={<Hammer className="size-4" />} label="I have enough, make it" busy={busy === 'go'} strong onClick={() => void run('go', () => act.wait(s.id, false), 'It’s yours to make. The clock is running.')} />
        {!s.waiting_since && <Choice icon={<Hourglass className="size-4" />} label="Wait for answers" busy={busy === 'wait'} onClick={() => void run('wait', () => act.wait(s.id, true), 'The clock is stopped. You get an alert when they answer.')} />}
        <Choice icon={<Send className="size-4" />} label={last ? 'Ask them again' : 'Send the questions'} on={open} disabled={going} onClick={() => setOpen((v) => !v)} />
      </div>
      {open && !going && (
        <div className="mt-3">
          <Textarea aria-label={`Email to ${first}`} rows={Math.min(18, body.split('\n').length + 1)} value={body} onChange={(e) => setText(e.target.value)} />
          <p className="text-2 mt-1.5 text-[13px]">{`Goes from ${s.inbox || 'the same inbox'}, in the same thread. The signature is added for you.`}</p>
          <HoldButton tone="iris" className="mt-2.5" busy={busy === 'ask'} disabled={body.trim().length < 10} onDone={() => void run('ask', () => act.askAgain(s.id, body), `Asking ${first}. You get an alert when they answer.`)}>{`Hold to send to ${first}`}</HoldButton>
        </div>
      )}
    </div>
  );
}

function Choice({ icon, label, onClick, busy, on, strong, disabled }: { icon: React.ReactNode; label: string; onClick: () => void; busy?: boolean; on?: boolean; strong?: boolean; disabled?: boolean }) {
  return (
    <button type="button" onClick={onClick} disabled={busy || disabled} aria-expanded={on}
      className={clsx('m-press flex h-12 items-center justify-center gap-2 rounded-full px-3 text-[14px] font-extrabold disabled:opacity-50', strong ? 'bg-[var(--btn)] text-[color:var(--btn-text)]' : 'bg-[var(--fill)]', on && 'shadow-[inset_0_0_0_1.5px_var(--color-iris)]')}>
      {icon}{busy ? 'Working…' : label}
    </button>
  );
}
