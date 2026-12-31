/**
 * Admin: automatic texts. Switch a rep's list on and their next texts go out by themselves, from
 * their own Zoom number, in the same words, order and hours as by hand. Only people whose signed
 * form has been loaded here are texted.
 */
import { useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { ShieldCheck, Upload, Zap } from 'lucide-react';
import { readWorkbook, tableOf, text } from '@/admin/workbook';
import { prettyPhone } from '@/data/textKit';
import { isoDate, loadConsents, setCampaign, useCampaigns, type Campaign, type ConsentResult } from '@/data/zoomTexts';
import { Button, Input, Panel, Picker, Switch, Textarea } from '@/ui/kit';
import { useToast } from '@/ui/toast';

const n = (v: number) => v.toLocaleString('en-US');

export function AutoTexts() {
  const list = useCampaigns(true);
  const [adding, setAdding] = useState(false);
  if (!list.isSuccess || !list.data.length) return null;
  const missing = list.data.reduce((a, c) => a + c.no_consent, 0);
  return (
    <Panel className="mb-4">
      <div className="mb-1 flex items-center gap-2 text-[14px] font-bold"><Zap className="size-4 text-iris" /> Automatic texts</div>
      <p className="text-2 mb-3 text-[13px]">
        Same messages, same order, 9am to 8pm their time, from each person's own Zoom number. It stops for anyone who replies or says stop.
      </p>
      <div className="divide-y divide-[var(--hairline)]">{list.data.map((c) => <Row key={c.profile_id} c={c} />)}</div>
      <div className="mt-3 flex flex-wrap items-center gap-3">
        <Button icon={<ShieldCheck className="size-4" />} onClick={() => setAdding((a) => !a)}>{adding ? 'Close' : 'Add signed forms'}</Button>
        {missing > 0 && <span className="text-2 text-[13px]">{n(missing)} due texts are waiting for a signed form.</span>}
      </div>
      {adding && <SignedForms />}
    </Panel>
  );
}

function Row({ c }: { c: Campaign }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [perDay, setPerDay] = useState(String(c.per_day));
  const [busy, setBusy] = useState(false);
  const count = Math.min(250, Math.max(1, Math.floor(Number(perDay)) || 50));
  const save = async (on: boolean) => {
    if (busy) return;
    setBusy(true);
    try {
      await setCampaign(c.profile_id, on, count);
      setPerDay(String(count));
      await qc.invalidateQueries({ queryKey: ['text-campaigns'] });
      if (on !== c.is_on) toast({ title: on ? `On for ${c.full_name}` : `Off for ${c.full_name}`, tone: 'success', duration: 1800 });
    } catch (e) {
      toast({ title: 'Not saved', body: (e as Error).message, tone: 'danger' });
    } finally { setBusy(false); }
  };
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2 py-3">
      <div className="min-w-[11rem] flex-1">
        <div className="text-[14px] font-bold">{c.full_name}</div>
        <div className="text-2 text-[12.5px]">{c.phone_number ? prettyPhone(c.phone_number) : 'Zoom not connected yet'} · {n(c.ready)} ready · {n(c.sent_24h)} sent in 24 hours</div>
        {c.problem && <div className="mt-0.5 text-[12.5px] font-semibold text-bad">{c.problem}</div>}
      </div>
      <label className="text-2 flex items-center gap-2 text-[12.5px]">
        <Input className="w-[72px]" inputMode="numeric" value={perDay} aria-label={`Texts a day for ${c.full_name}`}
          onChange={(e) => setPerDay(e.target.value.replace(/\D/g, '').slice(0, 3))} onBlur={() => { if (count !== c.per_day) void save(c.is_on); }} /> a day
      </label>
      {c.phone_number && <Switch checked={c.is_on} onChange={(v) => void save(v)} label={c.is_on ? 'On' : 'Off'} />}
    </div>
  );
}

/** Only phone numbers and dates leave this screen; the forms themselves stay with whoever holds them. */
function SignedForms() {
  const qc = useQueryClient();
  const toast = useToast();
  const input = useRef<HTMLInputElement>(null);
  const [brand, setBrand] = useState<'nuuke' | 'story_house'>('nuuke');
  const [how, setHow] = useState('');
  const [wording, setWording] = useState('');
  const [busy, setBusy] = useState(false);
  const [res, setRes] = useState<ConsentResult | null>(null);
  const okay = how.trim().length >= 3 && wording.trim().length >= 10;

  const upload = async (file: File) => {
    setBusy(true);
    setRes(null);
    try {
      const { header, body } = (await readWorkbook(file)).map(tableOf).sort((a, b) => b.body.length - a.body.length)[0] ?? { header: [], body: [] };
      const phone = header.findIndex((h) => /phone|number|mobile|whatsapp/i.test(h));
      const date = header.findIndex((h) => /date|signed|timestamp/i.test(h));
      if (phone < 0 || date < 0) throw new Error('The sheet needs two columns: Phone, and Date signed.');
      const rows = body.map((r) => ({ phone: text(r[phone]), date: isoDate(r[date]) })).filter((r) => r.phone);
      if (!rows.length) throw new Error('No phone numbers in that sheet.');
      setRes(await loadConsents(brand, how.trim(), wording.trim(), rows));
      await qc.invalidateQueries({ queryKey: ['text-campaigns'] });
    } catch (e) {
      toast({ title: 'Not loaded', body: (e as Error).message, tone: 'danger' });
    } finally { setBusy(false); }
  };

  return (
    <div className="mt-3 grid gap-3 rounded-2xl border border-[var(--hairline)] p-3.5">
      <p className="text-2 text-[13px]">
        Upload a sheet with two columns, <b className="text-[color:var(--text)]">Phone</b> and <b className="text-[color:var(--text)]">Date signed</b>. Only those two are saved. Keep the forms yourself: Zoom can ask to see them.
      </p>
      <Picker label="They agreed to texts from" value={brand} onChange={setBrand} options={[{ value: 'nuuke', label: 'NUUKE' }, { value: 'story_house', label: 'Story&House' }]} />
      <Input label="Which form" value={how} onChange={(e) => setHow(e.target.value)} placeholder="e.g. WhatsApp permission form, spring 2026" />
      <Textarea label="The exact words they signed" rows={3} value={wording} onChange={(e) => setWording(e.target.value)} placeholder="Copy the sentence about text messages from the form" />
      <div className="flex flex-wrap items-center gap-3">
        <Button variant="primary" loading={busy} disabled={!okay} icon={<Upload className="size-4" />} onClick={() => input.current?.click()}>Upload sheet</Button>
        <input ref={input} type="file" accept=".csv,.xlsx,.xlsm,text/csv" className="hidden" aria-label="Signed forms sheet"
          onChange={(e) => { const f = e.target.files?.[0]; if (f) void upload(f); e.target.value = ''; }} />
        {res && (
          <span className="text-[13px]"><b>{n(res.saved)} saved.</b>{' '}
            <span className="text-2">{[res.not_on_a_list && `${n(res.not_on_a_list)} aren't on a texting list.`, res.no_date_or_phone && `${n(res.no_date_or_phone)} had no usable phone or date.`].filter(Boolean).join(' ')}</span>
          </span>
        )}
      </div>
    </div>
  );
}
