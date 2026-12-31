import { useEffect, useMemo, useState } from 'react';
import clsx from 'clsx';
import { ArrowDown, ArrowUp, Copy, Eye, FileSpreadsheet, Globe, Layers, Pencil, Plus, ScrollText, Search, Trash2, Wand2 } from 'lucide-react';
import { useQuery } from '@tanstack/react-query';
import { useAuth } from '@/app/auth';
import { useSettings, usePeople } from '@/data/common';
import { useFilterOptions } from '@/data/sales';
import { useLeadSheets } from '@/data/sheets';
import {
  SECTION_CHIP, SECTION_ORDER, TOKENS, chipLabel, fill, leadLocalTime, tokenValues, useCallScripts, useSaveScript,
  type CallScript, type ScriptScope, type ScriptSection,
} from '@/data/scripts';
import { must, supabase } from '@/lib/supabase';
import type { Lead } from '@/lib/types';
import { copyText } from '@/lib/clipboard';
import { ago } from '@/lib/format';
import { Button, Empty, Input, PageHeader, Panel, Picker, Pill, Sheet, Skeleton, Switch } from '@/ui/kit';
import { useToast } from '@/ui/toast';
import { useConfirm } from '@/ui/confirm';
import { ScriptLines } from '@/sales/CallScriptPanel';
import { buildOutreach } from '@/sales/outreach';

const SCOPES: { value: ScriptScope; label: string; hint: string; icon: typeof Layers }[] = [
  { value: 'sheet', label: 'A call sheet', hint: 'Every lead on one cold call sheet', icon: FileSpreadsheet },
  { value: 'platform', label: 'A platform', hint: 'Leads from one platform, e.g. Bark', icon: Globe },
  { value: 'service', label: 'A service', hint: 'Leads asking for one service, e.g. Mobile App', icon: Layers },
  { value: 'default', label: 'Everyone else', hint: 'Leads no other script matches', icon: ScrollText },
];
const ORDER: ScriptScope[] = ['sheet', 'platform', 'service', 'default'];

/** Admins write the call scripts the dialer shows beside the Call button. */
export default function ScriptsPage() {
  const scripts = useCallScripts();
  const sheets = useLeadSheets();
  const people = usePeople();
  const [editing, setEditing] = useState<Partial<CallScript> | null>(null);
  const sheetName = (id: string | null) => sheets.data?.find((x) => String(x.id) === id)?.name ?? `Sheet #${id}`;
  const target = (s: CallScript) => (s.scope === 'sheet' ? sheetName(s.scope_value) : s.scope === 'default' ? 'Every other lead' : s.scope_value);

  return (
    <>
      <PageHeader title="Call scripts"
        sub="What reps read beside the Call button. The dialer picks the first match: the lead's own opener, then its sheet, platform, service, then the default."
        right={<Button variant="iris" icon={<Plus className="size-4" />} onClick={() => setEditing({ scope: 'platform', title: '', sections: [{ key: 'opener', label: 'Opener', body: '' }], active: true })}>New script</Button>} />

      {scripts.isLoading ? <Skeleton className="h-64" /> : !scripts.data?.length ? (
        <Panel><Empty title="No scripts yet" body="Add one, and every rep sees it in the dialer." /></Panel>
      ) : (
        <div className="space-y-5">
          {ORDER.map((scope) => {
            const list = scripts.data!.filter((s) => s.scope === scope);
            if (!list.length) return null;
            const meta = SCOPES.find((x) => x.value === scope)!;
            return (
              <Panel key={scope} padded={false}>
                <div className="flex items-center gap-2 px-5 pb-2 pt-4 text-[13px] font-extrabold uppercase tracking-wide text-[color:var(--text-2)] [.midnight_&]:normal-case [.midnight_&]:tracking-normal">
                  <meta.icon className="size-4" />{scope === 'default' ? 'Default' : `By ${scope}`}
                </div>
                <div className="divide-y divide-[color:var(--hairline,rgba(127,127,127,.15))]">
                  {list.map((s) => (
                    <div key={s.id} className="flex flex-wrap items-center gap-3 px-5 py-3.5">
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-[15px] font-bold">{s.title || 'Untitled script'}</span>
                          {!s.active && <Pill tone="neutral">Off</Pill>}
                        </div>
                        <div className="text-2 mt-0.5 text-[13px]">
                          For <b>{target(s)}</b> · {s.sections.map(chipLabel).join(' · ') || 'no sections'}
                        </div>
                        <div className="text-3 mt-0.5 text-[12px]">Saved {ago(s.updated_at)}{s.updated_by ? ` by ${people.data?.find((p) => p.id === s.updated_by)?.full_name ?? 'an admin'}` : ''}</div>
                      </div>
                      <Button variant="glass" icon={<Pencil className="size-4" />} onClick={() => setEditing(s)}>Edit</Button>
                    </div>
                  ))}
                </div>
              </Panel>
            );
          })}
        </div>
      )}

      <ScriptEditor value={editing} onClose={() => setEditing(null)} sheetName={sheetName} />
    </>
  );
}

/* ================================================================= editor */
function ScriptEditor({ value, onClose, sheetName }: { value: Partial<CallScript> | null; onClose: () => void; sheetName: (id: string | null) => string }) {
  const toast = useToast();
  const confirm = useConfirm();
  const { save, remove } = useSaveScript();
  const sheets = useLeadSheets(!!value);
  const opts = useFilterOptions();
  const [f, setF] = useState<Partial<CallScript>>({});
  const [busy, setBusy] = useState(false);
  const [focus, setFocus] = useState(0);
  useEffect(() => { if (value) { setF({ ...value, sections: (value.sections ?? []).map((x) => ({ ...x })) }); setFocus(0); } }, [value]);
  const sections = f.sections ?? [];
  const scope = (f.scope ?? 'platform') as ScriptScope;
  const setSec = (i: number, patch: Partial<ScriptSection>) => setF((x) => ({ ...x, sections: (x.sections ?? []).map((s, j) => (j === i ? { ...s, ...patch } : s)) }));
  const move = (i: number, d: -1 | 1) => setF((x) => {
    const a = [...(x.sections ?? [])]; const j = i + d;
    if (j < 0 || j >= a.length) return x;
    [a[i], a[j]] = [a[j], a[i]]; setFocus(j); return { ...x, sections: a };
  });
  const missing = SECTION_ORDER.filter((k) => !sections.some((s) => s.key === k));
  const add = (key?: string) => {
    const k = key ?? `section_${Date.now().toString(36)}`;
    setF((x) => ({ ...x, sections: [...(x.sections ?? []), { key: k, label: key ? SECTION_CHIP[key] : 'New section', body: '' }] }));
    setFocus(sections.length);
  };

  const valueOptions = scope === 'sheet'
    ? (sheets.data ?? []).map((s) => ({ value: String(s.id), label: s.name }))
    : scope === 'platform' ? (opts.data?.platforms ?? []).map((p) => ({ value: p.value, label: p.value, hint: `${p.count} leads` }))
    : scope === 'service' ? (opts.data?.services ?? []).map((p) => ({ value: p.value, label: p.value, hint: `${p.count} leads` })) : [];
  if (f.scope_value && scope !== 'default' && !valueOptions.some((o) => o.value === f.scope_value)) valueOptions.unshift({ value: f.scope_value, label: scope === 'sheet' ? sheetName(f.scope_value) : f.scope_value });

  const submit = async () => {
    if (!sections.length) { toast({ title: 'Add at least one section', tone: 'danger' }); return; }
    if (sections.some((s) => !s.label.trim())) { toast({ title: 'Every section needs a name', tone: 'danger' }); return; }
    const keys = sections.map((s) => s.key);
    if (new Set(keys).size !== keys.length) { toast({ title: 'Two sections are the same kind. Rename or remove one.', tone: 'danger' }); return; }
    setBusy(true);
    try {
      await save({ ...f, scope, sections: sections.map((s) => ({ key: s.key, label: s.label.trim(), body: s.body.replace(/\r/g, '').trim() })) });
      toast({ title: f.id ? 'Script saved' : 'Script added', body: 'Reps see it on their next card.', tone: 'success' });
      onClose();
    } catch (e) { toast({ title: 'Not saved', body: (e as Error).message, tone: 'danger' }); } finally { setBusy(false); }
  };

  return (
    <Sheet open={!!value} onClose={onClose} width={1180} title={f.id ? `Edit: ${f.title || 'script'}` : 'New call script'}
      footer={<div className="flex w-full items-center gap-2">
        {f.id && <Button variant="ghost" icon={<Trash2 className="size-4" />} onClick={async () => {
          if (!(await confirm({ title: 'Delete this script?', body: 'Leads it covered fall back to the next match.', confirm: 'Delete', danger: true }))) return;
          try { await remove(f.id!); toast({ title: 'Script deleted' }); onClose(); } catch (e) { toast({ title: 'Not deleted', body: (e as Error).message, tone: 'danger' }); }
        }}>Delete</Button>}
        {f.id && <Button variant="ghost" icon={<Copy className="size-4" />} onClick={() => setF((x) => ({ ...x, id: undefined, title: `${x.title} (copy)`, scope_value: scope === 'default' ? null : '' }))}>Duplicate</Button>}
        <div className="flex-1" />
        <Button variant="glass" onClick={onClose}>Cancel</Button>
        <Button variant="iris" loading={busy} onClick={() => void submit()}>{f.id ? 'Save script' : 'Add script'}</Button>
      </div>}>
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]">
        <div className="space-y-4">
          <Input label="Title" placeholder="e.g. Bark app leads" value={f.title ?? ''} onChange={(e) => setF({ ...f, title: e.target.value })} />
          <div>
            <div className="label">Who gets it</div>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {SCOPES.map((o) => (
                <button key={o.value} type="button" aria-pressed={scope === o.value} title={o.hint}
                  onClick={() => setF({ ...f, scope: o.value, scope_value: o.value === 'default' ? null : o.value === scope ? f.scope_value : '' })}
                  className={clsx('flex items-center gap-2 rounded-2xl border-2 px-3 py-2.5 text-left text-[13px] font-bold',
                    scope === o.value ? 'border-iris bg-iris/10' : 'fill border-transparent')}>
                  <o.icon className={clsx('size-4 shrink-0', scope === o.value ? 'text-iris' : 'text-3')} />{o.label}
                </button>
              ))}
            </div>
          </div>
          {scope !== 'default' && (
            <div className="grid gap-3 sm:grid-cols-2">
              <Picker label={scope === 'sheet' ? 'Sheet' : scope === 'platform' ? 'Platform' : 'Service'} value={f.scope_value ?? ''}
                onChange={(v) => setF({ ...f, scope_value: v })} options={valueOptions} placeholder="Choose…" />
              {scope !== 'sheet' && <Input label="…or type it" placeholder={scope === 'platform' ? 'e.g. Bark' : 'e.g. Mobile App'} value={f.scope_value ?? ''} onChange={(e) => setF({ ...f, scope_value: e.target.value })} />}
            </div>
          )}
          <div className="fill flex items-center justify-between gap-3 rounded-[18px] p-3.5">
            <div><div className="text-[14px] font-bold">Live</div><div className="text-2 text-[12.5px]">Turn off to stop reps seeing it without deleting it.</div></div>
            <Switch checked={f.active ?? true} onChange={(active) => setF({ ...f, active })} />
          </div>

          <div>
            <div className="mb-2 flex flex-wrap items-center gap-2">
              <span className="label !mb-0">Sections</span>
              <span className="text-3 text-[12px]">The panel opens on the Opener. Plain text; one paragraph per line; "question → answer" lines show the question in bold.</span>
            </div>
            <div className="space-y-3">
              {sections.map((s, i) => (
                <div key={i} className={clsx('rounded-[18px] p-3 ring-1', focus === i ? 'bg-iris/8 ring-iris/30' : 'fill ring-transparent')} onFocus={() => setFocus(i)}>
                  <div className="flex flex-wrap items-center gap-2">
                    <input value={s.label} onChange={(e) => setSec(i, { label: e.target.value })} placeholder="Section name"
                      className="field h-9 min-w-[180px] flex-1 !text-[14px] font-bold" aria-label="Section name" />
                    <select value={(SECTION_ORDER as readonly string[]).includes(s.key) ? s.key : 'other'} aria-label="Which chip it is"
                      onChange={(e) => setSec(i, { key: e.target.value === 'other' ? `section_${i + 1}` : e.target.value })}
                      className="field h-9 w-[150px] !text-[13px]">
                      {SECTION_ORDER.map((k) => <option key={k} value={k}>{SECTION_CHIP[k]}</option>)}
                      <option value="other">Other</option>
                    </select>
                    <button type="button" className="text-3 grid size-9 place-items-center rounded-xl hover:bg-[var(--fill-2)]" aria-label="Move up" onClick={() => move(i, -1)}><ArrowUp className="size-4" /></button>
                    <button type="button" className="text-3 grid size-9 place-items-center rounded-xl hover:bg-[var(--fill-2)]" aria-label="Move down" onClick={() => move(i, 1)}><ArrowDown className="size-4" /></button>
                    <button type="button" className="text-3 grid size-9 place-items-center rounded-xl hover:bg-[var(--fill-2)] hover:text-bad" aria-label="Remove section"
                      onClick={() => setF((x) => ({ ...x, sections: (x.sections ?? []).filter((_, j) => j !== i) }))}><Trash2 className="size-4" /></button>
                  </div>
                  <textarea value={s.body} onChange={(e) => setSec(i, { body: e.target.value })} rows={Math.min(12, Math.max(3, s.body.split('\n').length + 1))}
                    placeholder="What to say. Use {first name}, {topic}, {my name}…" spellCheck
                    className="field mt-2 !h-auto w-full resize-y py-2 !text-[14px] leading-relaxed" />
                </div>
              ))}
              <div className="flex flex-wrap gap-2">
                {missing.map((k) => <Button key={k} size="sm" variant="glass" icon={<Plus className="size-3.5" />} onClick={() => add(k)}>{SECTION_CHIP[k]}</Button>)}
                <Button size="sm" variant="ghost" icon={<Plus className="size-3.5" />} onClick={() => add()}>Other section</Button>
              </div>
            </div>
          </div>
          <Tokens />
        </div>

        <div className="min-w-0 lg:sticky lg:top-0 lg:self-start">
          <Preview sections={sections} />
        </div>
      </div>
    </Sheet>
  );
}

function Tokens() {
  const toast = useToast();
  return (
    <div className="fill rounded-[18px] p-3.5">
      <div className="mb-2 flex items-center gap-1.5 text-[12.5px] font-extrabold"><Wand2 className="size-4 text-iris" />Tokens (click to copy)</div>
      <div className="grid gap-1 sm:grid-cols-2">
        {TOKENS.map((t) => (
          <button key={t.token} type="button" title={t.means} onClick={async () => { await copyText(t.token); toast({ title: `${t.token} copied`, tone: 'success', duration: 1200 }); }}
            className="flex min-w-0 items-baseline gap-2 rounded-lg px-1.5 py-1 text-left hover:bg-[var(--fill-2)]">
            <code className="shrink-0 font-mono text-[12px] font-bold text-iris">{t.token}</code>
            <span className="text-3 truncate text-[11.5px]">{t.means}</span>
          </button>
        ))}
      </div>
      <p className="text-3 mt-2 text-[11.5px]">A token the lead doesn't have shows to the rep as a red [missing: …] chip.</p>
    </div>
  );
}

/** The draft as a rep would see it, for any lead picked by name. */
function Preview({ sections }: { sections: ScriptSection[] }) {
  const { profile } = useAuth();
  const settings = useSettings();
  const [q, setQ] = useState('');
  const [lead, setLead] = useState<Lead | null>(null);
  const [active, setActive] = useState(0);
  const found = useQuery({
    queryKey: ['script-preview-leads', q.trim()],
    enabled: q.trim().length >= 2,
    queryFn: async () => must(await supabase.from('leads').select('*').ilike('name', `%${q.trim().replace(/[%_]/g, '')}%`).order('id', { ascending: false }).limit(8)) as Lead[],
  });
  const values = useMemo(() => (lead ? tokenValues({
    lead, repName: profile?.full_name, repNumber: profile?.callback_number,
    callOpener: buildOutreach({ lead, repName: profile?.full_name ?? '', repTitle: profile?.title, company: settings.data?.company_name ?? 'NUUKE',
      pitch: settings.data?.company_pitch, website: settings.data?.company_website, bookingLink: settings.data?.booking_link }).call.opener,
  }) : null), [lead, profile, settings.data]);
  const sec = sections[Math.min(active, sections.length - 1)];
  const local = lead ? leadLocalTime(lead) : null;
  const gaps = values ? new Set(sections.flatMap((s) => fill(s.body, values).filter((p) => 'missing' in p).map((p) => (p as { missing: string }).missing))) : new Set<string>();
  return (
    <div className="rounded-[24px] bg-[linear-gradient(135deg,rgba(124,92,255,.13),rgba(90,184,255,.08))] p-4 ring-1 ring-iris/25">
      <div className="mb-3 flex items-center gap-2 text-[14px] font-extrabold"><Eye className="size-4 text-iris" />Preview against a lead</div>
      <div className="relative">
        <Input leading={<Search className="size-4" />} placeholder="Type a lead's name…" value={q} onChange={(e) => setQ(e.target.value)} />
        {q.trim().length >= 2 && !lead && (
          <div className="glass-strong mt-1.5 max-h-56 overflow-auto rounded-2xl p-1">
            {found.isLoading ? <div className="text-3 px-3 py-2 text-[13px]">Searching…</div>
              : !found.data?.length ? <div className="text-3 px-3 py-2 text-[13px]">No lead by that name.</div>
              : found.data.map((l) => (
                <button key={l.id} type="button" onClick={() => { setLead(l); setQ(l.name); setActive(0); }}
                  className="flex w-full flex-col rounded-xl px-3 py-2 text-left hover:bg-[var(--fill-2)]">
                  <span className="text-[13.5px] font-semibold">{l.name || 'Unnamed lead'}</span>
                  <span className="text-3 text-[12px]">{[l.platform, l.service].filter(Boolean).join(' · ') || 'No platform'} · #{l.id}</span>
                </button>
              ))}
          </div>
        )}
      </div>
      {lead && (
        <div className="mt-3">
          <div className="text-2 flex flex-wrap items-center gap-2 text-[12.5px]">
            <b className="text-[color:var(--text)]">{lead.name}</b>
            {local && <Pill tone={local.open ? 'great' : 'warn'}>{local.time} {local.label}</Pill>}
            <button type="button" className="text-iris font-bold" onClick={() => { setLead(null); setQ(''); }}>Change</button>
          </div>
          {gaps.size > 0 && <p className="mt-1.5 text-[12.5px] font-semibold text-bad">This lead has no {[...gaps].join(', ')}.</p>}
          <div className="mt-3 flex flex-wrap gap-1.5">
            {sections.map((s, i) => (
              <button key={i} type="button" onClick={() => setActive(i)}
                className={clsx('h-8 rounded-full px-3 text-[13px] font-bold', i === active ? 'bg-iris text-white' : 'bg-[var(--glass-strong)] text-2')}>{chipLabel(s)}</button>
            ))}
          </div>
          {sec && values && (
            <div className="mt-3 max-h-[420px] overflow-auto rounded-[18px] bg-[var(--glass-strong)] p-3.5">
              <ScriptLines body={sec.body} values={values} />
            </div>
          )}
        </div>
      )}
      {!lead && <p className="text-3 mt-3 text-[12.5px]">Pick a lead to see this script with their details filled in, before you save.</p>}
    </div>
  );
}
