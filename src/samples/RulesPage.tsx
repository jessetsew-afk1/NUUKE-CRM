/**
 * The house rules for free samples. Project managers edit any section; the Claude prompt on every
 * sample is written from whatever is here. "Back to first version" undoes an edit.
 */
import { Fragment, useState, type ReactNode } from 'react';
import clsx from 'clsx';
import { ChevronDown, Pencil, RotateCcw } from 'lucide-react';
import { usePeople } from '@/data/common';
import { ago, firstName } from '@/lib/format';
import { useToast } from '@/ui/toast';
import { useConfirm } from '@/ui/confirm';
import { Button, Skeleton } from '@/ui/kit';
import { SectionTitle } from '@/m/ui';
import { useRules, useSaveRule, type Rule } from './prompt';
import type { RuleGroup } from './rules';

const GROUPS: RuleGroup[] = ['Basics', 'Clips', 'Niches', 'Books', 'Build', 'Sources'];

export default function RulesPage() {
  const rules = useRules();
  if (rules.isLoading) return <div className="grid gap-2"><Skeleton className="h-16 rounded-[22px]" /><Skeleton className="h-16 rounded-[22px]" /></div>;
  if (rules.error) return <p className="text-2 py-6">{(rules.error as Error).message}</p>;
  return (
    <div className="pb-8">
      <p className="text-2 -mt-1 mb-2 px-1 text-[14px] font-semibold">Every sample's Claude prompt is written from these. Change them when something works better.</p>
      {GROUPS.map((g) => {
        const items = (rules.data ?? []).filter((r) => r.group === g);
        if (!items.length) return null;
        return (
          <Fragment key={g}>
            <SectionTitle>{g}</SectionTitle>
            <div className="grid gap-1.5">{items.map((r) => <Section key={r.key} r={r} />)}</div>
          </Fragment>
        );
      })}
    </div>
  );
}

function Section({ r }: { r: Rule }) {
  const [open, setOpen] = useState(false);
  const [edit, setEdit] = useState(false);
  const [text, setText] = useState(r.body);
  const [busy, setBusy] = useState(false);
  const { save, reset } = useSaveRule();
  const people = usePeople();
  const toast = useToast();
  const confirm = useConfirm();
  const by = r.edited?.by ? firstName(people.data?.find((p) => p.id === r.edited!.by)?.full_name) : null;
  return (
    <div className="glass overflow-hidden rounded-[22px]">
      <button type="button" onClick={() => setOpen((o) => !o)} className="flex w-full items-center gap-3 px-4 py-3.5 text-left" aria-expanded={open}>
        <span className="min-w-0 flex-1">
          <span className="block font-extrabold">{r.title}</span>
          <span className="text-3 block text-[12px] font-semibold">{r.edited ? `Edited${by ? ` by ${by}` : ''} ${ago(r.edited.at)}` : r.prompt ? 'Prompt template · first version' : 'First version'}</span>
        </span>
        <ChevronDown className={clsx('text-3 size-4 transition-transform', open && 'rotate-180')} />
      </button>
      {open && (
        <div className="px-4 pb-4">
          {edit ? (
            <>
              <textarea className="field min-h-[320px] font-mono text-[13px]" value={text} onChange={(e) => setText(e.target.value)} />
              <div className="mt-2 flex flex-wrap gap-2">
                <Button variant="primary" loading={busy} onClick={async () => {
                  setBusy(true);
                  try { await save(r.key, text.trim()); setEdit(false); toast({ title: `${r.title} saved`, body: 'New prompts use it from now on.', tone: 'success' }); }
                  catch (e) { toast({ title: (e as Error).message, tone: 'danger' }); }
                  setBusy(false);
                }}>Save</Button>
                <Button variant="ghost" onClick={() => { setText(r.body); setEdit(false); }}>Cancel</Button>
              </div>
            </>
          ) : (
            <>
              <div className={clsx('text-[14px] leading-relaxed', r.prompt && 'whitespace-pre-wrap rounded-2xl bg-[var(--fill)] p-3 font-mono text-[12.5px]')}>
                {r.prompt ? r.body : <Markdown text={r.body} />}
              </div>
              {r.key !== 'sources' && (
                <div className="mt-3 flex flex-wrap gap-2">
                  <Button size="sm" icon={<Pencil className="size-3.5" />} onClick={() => { setText(r.body); setEdit(true); }}>Edit</Button>
                  {r.edited && (
                    <Button size="sm" variant="ghost" icon={<RotateCcw className="size-3.5" />}
                      onClick={async () => {
                        if (await confirm({ title: 'Go back to the first version of this section?', confirm: 'Go back', danger: true })) void reset(r.key).catch((e: Error) => toast({ title: e.message, tone: 'danger' }));
                      }}>
                      Back to first version
                    </Button>
                  )}
                </div>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}

/** Just enough Markdown for the rules: headings, lists, bold, italics and links. */
function Markdown({ text }: { text: string }) {
  const out: ReactNode[] = [];
  text.split('\n').forEach((raw, i) => {
    const line = raw.replace(/\s+$/, '');
    if (!line.trim()) { out.push(<div key={i} className="h-2" />); return; }
    const h = line.match(/^#{2,4}\s+(.*)$/);
    if (h) { out.push(<div key={i} className="mt-2 font-extrabold">{inline(h[1])}</div>); return; }
    const li = line.match(/^(\s*)(?:[-*]|\d+\.)\s+(.*)$/);
    if (li) {
      const n = line.trim().match(/^(\d+)\./)?.[1];
      out.push(<div key={i} className="flex gap-2" style={{ paddingLeft: li[1].length * 8 }}><span className="text-3 w-4 flex-none text-right">{n ? `${n}.` : '•'}</span><span className="min-w-0 flex-1">{inline(li[2])}</span></div>);
      return;
    }
    out.push(<p key={i}>{inline(line)}</p>);
  });
  return <>{out}</>;
}

function inline(t: string): ReactNode[] {
  const parts = t.split(/(\*\*[^*]+\*\*|\*[^*]+\*|https?:\/\/\S+)/g).filter(Boolean);
  return parts.map((p, i) => {
    if (p.startsWith('**')) return <b key={i}>{p.slice(2, -2)}</b>;
    if (p.startsWith('*') && p.endsWith('*') && p.length > 2) return <i key={i} className="text-2">{p.slice(1, -1)}</i>;
    if (/^https?:\/\//.test(p)) return <a key={i} href={p} target="_blank" rel="noreferrer" className="break-all text-iris underline underline-offset-2">{p.replace(/^https?:\/\//, '')}</a>;
    return <Fragment key={i}>{p}</Fragment>;
  });
}
