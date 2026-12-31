/**
 * Admin: automatic texts. Switch a rep's list on and their next texts go out by themselves, from
 * their own Zoom number, in the same words, order and hours as by hand. Only people whose signed
 * form has been loaded here are texted.
 */
import { useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { ShieldCheck, Upload, Zap } from 'lucide-react';
import { readWorkbook, text, type Cell } from '@/admin/workbook';
import { prettyPhone } from '@/data/textKit';
import { consentTable, guessColumns, isoDate, loadConsents, setCampaign, useCampaigns, type Campaign, type ConsentResult } from '@/data/zoomTexts';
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
  const [sheet, setSheet] = useState<{ name: string; header: string[]; body: unknown[][] } | null>(null);
  const [phone, setPhone] = useState<string | null>(null);
  const [date, setDate] = useState<string | null>(null);
  const [order, setOrder] = useState<'mdy' | 'dmy'>('mdy');
  const okay = how.trim().length >= 3 && wording.trim().length >= 10;

  // The file is read here, on this computer. Nothing is sent until Save, and then only phone and date.
  const open = async (file: File) => {
    setRes(null);
    try {
      const t = (await readWorkbook(file)).map((x) => consentTable(x.rows)).sort((a, b) => b.body.length - a.body.length)[0];
      if (!t?.body.length) throw new Error('That sheet looks empty.');
      const g = guessColumns(t.header);
      setSheet({ name: file.name, ...t });
      setPhone(g.phone >= 0 ? String(g.phone) : null);
      setDate(g.date >= 0 ? String(g.date) : null);
    } catch (e) {
      toast({ title: 'Not opened', body: (e as Error).message, tone: 'danger' });
    }
  };
  const rows = sheet && phone !== null && date !== null
    ? sheet.body.map((r) => ({ phone: text(r[+phone] as Cell), date: isoDate(r[+date], order === 'dmy') })) : [];
  const phones = rows.filter((r) => { const d = r.phone.replace(/\D/g, ''); return d.length === 10 || (d.length > 10 && d.length < 16); }).length;
  const dates = rows.filter((r) => r.date).length;
  const cols = (sheet?.header ?? []).map((h, i) => ({ value: String(i), label: h || `Column ${i + 1}` }));

  const save = async () => {
    setBusy(true);
    try {
      setRes(await loadConsents(brand, how.trim(), wording.trim(), rows.filter((r) => r.phone)));
      setSheet(null);
      await qc.invalidateQueries({ queryKey: ['text-campaigns'] });
    } catch (e) {
      toast({ title: 'Not saved', body: (e as Error).message, tone: 'danger' });
    } finally { setBusy(false); }
  };

  return (
    <div className="mt-3 grid gap-3 rounded-2xl border border-[var(--hairline)] p-3.5">
      <p className="text-2 text-[13px]">
        Your sheet opens on this computer only. You pick the phone column and the column with the day each person signed; <b className="text-[color:var(--text)]">nothing else is sent or saved</b>. Keep the forms yourself: Zoom can ask to see them.
      </p>
      <Picker label="They agreed to texts from" value={brand} onChange={setBrand} options={[{ value: 'nuuke', label: 'NUUKE' }, { value: 'story_house', label: 'Story&House' }]} />
      <Input label="Which form" value={how} onChange={(e) => setHow(e.target.value)} placeholder="e.g. WhatsApp permission form, spring 2026" />
      <Textarea label="The exact words they signed" rows={3} value={wording} onChange={(e) => setWording(e.target.value)} placeholder="Copy the sentence about text messages from the form" />
      {sheet && (
        <div className="grid gap-3 rounded-2xl bg-[var(--fill)] p-3.5">
          <div className="text-[13px] font-bold">{n(sheet.body.length)} rows</div>
          <div className="grid gap-3 sm:grid-cols-3">
            <Picker label="Phone number" value={phone} onChange={setPhone} options={cols} placeholder="Pick the column" />
            <Picker label="Day they signed" value={date} onChange={setDate} options={cols} placeholder="Pick the column" />
            <Picker label="Dates are written" value={order} onChange={setOrder} options={[{ value: 'mdy', label: 'Month / day' }, { value: 'dmy', label: 'Day / month' }]} />
          </div>
          {rows.length > 0 && (
            <p className="text-2 text-[13px]" role="status">
              {n(phones)} phone numbers and {n(dates)} dates can be read.
              {dates === 0 && " That column has no dates in it. Pick the one with the day they signed."}
              {phones === 0 && " That column has no full phone numbers. Pick another."}
            </p>
          )}
          <p className="text-3 text-[12.5px]">This must be the day the person signed, not the day the lead came in. It's saved under your name as the record of their permission.</p>
        </div>
      )}
      <div className="flex flex-wrap items-center gap-3">
        <Button variant={sheet ? 'ghost' : 'primary'} icon={<Upload className="size-4" />} onClick={() => input.current?.click()}>{sheet ? 'Choose another sheet' : 'Choose sheet'}</Button>
        {sheet && <Button variant="primary" loading={busy} disabled={!okay || !phones || !dates} icon={<ShieldCheck className="size-4" />} onClick={save}>Save {n(Math.min(phones, dates))} records</Button>}
        {sheet && !okay && <span className="text-2 text-[13px]">Fill in which form and its exact words first.</span>}
        <input ref={input} type="file" accept=".csv,.xlsx,.xlsm,text/csv" className="hidden" aria-label="Signed forms sheet"
          onChange={(e) => { const f = e.target.files?.[0]; if (f) void open(f); e.target.value = ''; }} />
        {res && (
          <span className="text-[13px]"><b>{n(res.saved)} saved.</b>{' '}
            <span className="text-2">{[res.not_on_a_list && `${n(res.not_on_a_list)} aren't in the CRM for this brand.`, res.no_date_or_phone && `${n(res.no_date_or_phone)} had no usable phone or date.`].filter(Boolean).join(' ')}</span>
          </span>
        )}
      </div>
    </div>
  );
}
