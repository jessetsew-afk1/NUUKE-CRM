/**
 * One file, full screen, in Midnight, for the client and the team. Flip between versions, pin a
 * note on the exact spot of a design, read and resolve the notes, and act: the client approves
 * or asks for changes; the team uploads the next version or asks for a review.
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { format } from 'date-fns';
import clsx from 'clsx';
import { Download, ExternalLink, Eye, EyeOff, MapPin, MoreHorizontal, Send, Trash2, UploadCloud } from 'lucide-react';
import { useAuth } from '@/app/auth';
import {
  clientsOf, downloadUrl, embedUrl, isImage, isPdf, isVideo, useFileComments, useFiles, useProject, useProjectRefresh, useSignedUrl,
} from '@/data/projects';
import { reviewFile } from '@/data/work';
import { supabase } from '@/lib/supabase';
import type { FileComment, ProjectFile } from '@/lib/types';
import { ago, firstName } from '@/lib/format';
import { Floating, Spinner } from '@/ui/kit';
import { useToast } from '@/ui/toast';
import { UploadSheet } from '@/projects/Files';
import { usePeopleMap } from '@/projects/bits';
import { BackButton, Burst, Layer, MSeg, PaperSheet, PinMark, RoundButton, useScrollLock } from '@/m/sheet';

const QUICK = ['Bigger', 'Use our colours', 'Move this', 'Remove this', 'Different photo'];

export default function MidnightViewer() {
  const { id, fileId } = useParams();
  const projectId = Number(id);
  const { profile } = useAuth();
  const project = useProject(projectId);
  const files = useFiles(projectId);
  const navigate = useNavigate();
  const toast = useToast();
  const refresh = useProjectRefresh();
  const qc = useQueryClient();
  const people = usePeopleMap();
  const file = files.data?.find((f) => f.id === Number(fileId));
  const versions = useMemo(() => (files.data ?? []).filter((f) => file && (f.group_id ?? f.id) === (file.group_id ?? file.id)).sort((a, b) => a.version - b.version), [files.data, file]);
  const comments = useFileComments(file?.id);
  const isClient = profile?.role === 'client';
  const [pinMode, setPinMode] = useState(false);
  const [draft, setDraft] = useState<{ x: number; y: number } | null>(null);
  const [writing, setWriting] = useState(false);
  const [text, setText] = useState('');
  const [focus, setFocus] = useState<number | null>(null);
  const [asking, setAsking] = useState(false);
  const [askNote, setAskNote] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [moment, setMoment] = useState<'approved' | 'sent' | null>(null);
  const [more, setMore] = useState(false);
  const [newVersion, setNewVersion] = useState(false);
  const [hint, setHint] = useState<string | null>(null);
  const [shake, setShake] = useState(false);
  useScrollLock(true);
  useEffect(() => { setPinMode(false); setDraft(null); setFocus(null); setHint(null); }, [fileId]);

  const back = () => ((window.history.state as { idx?: number } | null)?.idx ? navigate(-1) : navigate(isClient ? `/projects/${projectId}` : `/projects/${projectId}/files`));
  if (files.isLoading || project.isLoading) return <Floating><div className="fixed inset-0 z-[60] grid place-items-center bg-black"><Spinner /></div></Floating>;
  if (!file || !project.data) {
    return (
      <Floating>
        <div className="fixed inset-0 z-[60] flex flex-col items-center justify-center gap-4 bg-black px-8 text-center text-white">
          <div className="m-display text-[26px]">This file isn't available</div>
          <p className="text-[15px] text-[#9a9aa3]">It may have been removed, or it hasn't been shared with you.</p>
          <button type="button" onClick={back} className="m-press h-12 rounded-full bg-white px-6 font-bold text-[#0b0b10]">Go back</button>
        </div>
      </Floating>
    );
  }

  const latest = versions.at(-1);
  const isLatest = latest?.id === file.id;
  const pending = file.review_status === 'pending';
  const canReview = isClient && pending && isLatest;
  const list = comments.data ?? [];
  const pinned = list.filter((c) => c.pin_x !== null && c.pin_y !== null);
  const pinNo = new Map(pinned.map((c, i) => [c.id, i + 1]));
  const mineOpen = pinned.filter((c) => !c.resolved_at && c.author_id === profile?.id && Date.parse(c.created_at) > Date.parse(file.review_requested_at ?? file.created_at));
  const open = list.filter((c) => !c.resolved_at).length;
  const maker = file.uploaded_by ? firstName(people.get(file.uploaded_by)?.full_name) : '';
  const clients = clientsOf(project.data);
  const who = clients.length === 1 ? firstName(clients[0].profile?.full_name) : project.data.client_name || 'the client';
  const reviewer = file.reviewed_by ? firstName(people.get(file.reviewed_by)?.full_name) : '';

  const nudge = (msg: string) => { setHint(msg); setShake(true); window.setTimeout(() => setShake(false), 450); };
  const savePin = async () => {
    if (!text.trim()) return;
    setBusy('pin');
    const { error } = await supabase.from('file_comments').insert({ file_id: file.id, body: text.trim(), pin_x: draft?.x ?? null, pin_y: draft?.y ?? null, author_id: profile!.id });
    setBusy(null);
    if (error) { toast({ title: error.message, tone: 'danger' }); return; }
    setDraft(null); setWriting(false); setText(''); setPinMode(false); setHint(null);
    void qc.invalidateQueries({ queryKey: ['file-comments', file.id] });
  };
  const resolve = async (c: FileComment) => {
    const done = !c.resolved_at;
    const { error } = await supabase.from('file_comments').update({ resolved_at: done ? new Date().toISOString() : null, resolved_by: done ? profile!.id : null }).eq('id', c.id);
    if (error) toast({ title: error.message, tone: 'danger' });
    void qc.invalidateQueries({ queryKey: ['file-comments', file.id] });
  };
  const decide = async (d: 'approved' | 'changes_requested') => {
    const note = d === 'changes_requested' ? (askNote.trim() || (mineOpen.length ? `See my ${mineOpen.length} pinned note${mineOpen.length === 1 ? '' : 's'} on the design.` : '')) : '';
    if (d === 'changes_requested' && !note) { nudge('Pin a note or write what should change'); return; }
    setBusy(d);
    try {
      await reviewFile(file.id, d, note);
      setAsking(false); setAskNote('');
      refresh(file.project_id);
      void qc.invalidateQueries({ queryKey: ['file-comments', file.id] });
      setMoment(d === 'approved' ? 'approved' : 'sent');
    } catch (e) { toast({ title: (e as Error).message, tone: 'danger' }); }
    finally { setBusy(null); }
  };
  const askReview = async () => {
    setBusy('ask');
    const { error } = await supabase.from('project_files').update({ review_status: 'pending', client_visible: true }).eq('id', file.id);
    setBusy(null);
    if (error) { toast({ title: error.message, tone: 'danger' }); return; }
    toast({ title: `${who[0].toUpperCase()}${who.slice(1)} has been asked to review it`, tone: 'success' });
    refresh(file.project_id);
  };
  const togglePin = () => {
    if (!isLatest) { nudge(`Switch to v${latest?.version} to leave notes`); return; }
    if (!isImage(file)) { setDraft(null); setWriting(true); return; }
    setPinMode((v) => !v); setHint(null);
  };

  const sub = [`v${file.version}`, format(new Date(file.created_at), 'd MMM'), maker ? `from ${maker}` : null].filter(Boolean).join(' · ');
  const status = !isClient ? (pending ? { c: 'bg-[#2a0f0d] text-[#ff8a82]', t: `With ${who} for review${file.review_requested_at ? ` · asked ${ago(file.review_requested_at)}` : ''}` }
    : file.review_status === 'approved' ? { c: 'bg-[#0d2a20] text-mint', t: `Approved${reviewer ? ` by ${reviewer}` : ''}${file.reviewed_at ? ` · ${ago(file.reviewed_at)}` : ''}` }
      : file.review_status === 'changes_requested' || file.review_status === 'rejected' ? { c: 'bg-[#2a1f08] text-[#ffc46b]', t: `${file.review_status === 'rejected' ? 'Not usable' : 'Changes asked'}${reviewer ? ` by ${reviewer}` : ''}${file.review_note ? `: \u201c${file.review_note}\u201d` : ''}` }
        : file.from_client ? { c: 'bg-[#0b2033] text-[#5ab8ff]', t: `Sent by ${firstName(people.get(file.uploaded_by ?? '')?.full_name) || 'the client'}` }
          : { c: 'bg-[#16161a] text-[#9a9aa3]', t: file.client_visible ? `Shared with ${who}` : `Internal · ${who} can't see this yet` })
    : !pending && file.review_status === 'approved' ? { c: 'bg-[#0d2a20] text-mint', t: 'You approved this' }
      : !pending && (file.review_status === 'changes_requested' || file.review_status === 'rejected') ? { c: 'bg-[#2a1f08] text-[#ffc46b]', t: 'You asked for changes. The team is on it.' } : null;

  return (
    <Floating>
      <div className="fixed inset-0 z-[60] flex flex-col bg-black text-white" style={{ paddingTop: 'calc(env(safe-area-inset-top) + 12px)', paddingBottom: 'calc(env(safe-area-inset-bottom) + 14px)' }}>
        <div className="mx-auto flex h-full w-full max-w-[760px] flex-col px-4">
          <div className="flex items-center gap-2.5">
            <BackButton onClick={back} />
            <span className="min-w-0 flex-1"><span className="block truncate font-extrabold">{file.title}</span><span className="block truncate text-[12px] text-[#9a9aa3]">{sub}</span></span>
            {versions.length > 1 && (
              <MSeg id={`v-${file.group_id ?? file.id}`} label="Version" small className="shrink-0" value={String(file.id)} onChange={(v) => navigate(`/projects/${projectId}/files/${v}`, { replace: true })}
                options={versions.slice(-3).map((v) => ({ v: String(v.id), label: `v${v.version}` }))} />
            )}
            <RoundButton label="More" onClick={() => setMore(true)}><MoreHorizontal className="size-5" /></RoundButton>
          </div>

          {!isLatest && latest && (
            <button type="button" onClick={() => navigate(`/projects/${projectId}/files/${latest.id}`, { replace: true })}
              className="m-rise m-press mt-2.5 flex h-11 items-center gap-2.5 rounded-full bg-[#2a1f08] pl-3.5 pr-2 text-[13px] font-bold text-[#ffc46b]">
              <span className="flex-1 text-left">You're looking at an older version</span>
              <span className="flex h-[30px] items-center rounded-full bg-[#ffc46b] px-3 font-extrabold text-[#2a1f08]">See v{latest.version}</span>
            </button>
          )}
          {status && isLatest && <p className={clsx('m-rise mt-2.5 line-clamp-2 rounded-[18px] px-3.5 py-2.5 text-[13px] font-bold', status.c)}>{status.t}</p>}

          {/* The artwork is the card, with the notes (or a hint about how to leave one) right under it. */}
          <Preview file={file} pins={pinned} pinNo={pinNo} focus={focus} onFocus={setFocus} pinMode={pinMode} draft={draft} shake={shake && pinMode}
            onPlace={(p) => { setDraft(p); setText(''); setWriting(true); }}
            below={list.length > 0 ? (
              <div className="mt-2.5 max-h-[24dvh] overflow-y-auto">
                <div className="grid gap-1.5">
                  {list.map((c) => {
                    const n = pinNo.get(c.id);
                    const by = people.get(c.author_id);
                    const canResolve = !isClient;
                    // The team sees open notes as white cards to work through; resolved ones go dark and struck through.
                    const paper = canResolve && !c.resolved_at && focus !== c.id;
                    return (
                      <div key={c.id} onClick={() => n && setFocus(focus === c.id ? null : c.id)}
                        className={clsx('m-rise flex items-start gap-2.5 rounded-[18px] px-3.5 py-3 transition-colors', focus === c.id ? 'bg-iris/20' : paper ? 'bg-white text-[#0b0b10]' : c.resolved_at ? 'bg-[#0b0b10]' : 'bg-[#121215]')}>
                        {n ? <PinMark n={n} size={22} color={c.resolved_at ? '#6e6e76' : '#7c5cff'} className="!border-0 !shadow-none" /> : <span className={clsx('mt-1.5 size-2 shrink-0 rounded-full', paper ? 'bg-[#c9c9d1]' : 'bg-[#3a3a42]')} />}
                        <span className="min-w-0 flex-1">
                          <span className={clsx('block text-[14px] leading-snug', c.resolved_at && 'text-[#8a8a93] line-through')}>{c.body}</span>
                          <span className="mt-0.5 block text-[11px] font-bold text-[#6e6e76]">{c.author_id === profile?.id ? 'You' : firstName(by?.full_name) || 'Someone'} · {ago(c.created_at)}</span>
                        </span>
                        {canResolve ? (
                          <button type="button" onClick={(e) => { e.stopPropagation(); void resolve(c); }}
                            className={clsx("m-press relative h-8 shrink-0 rounded-full px-3 text-[12px] font-bold after:absolute after:-inset-x-1 after:-inset-y-1.5 after:content-['']", c.resolved_at ? 'bg-[#1f3a2f] text-mint' : paper ? 'bg-[#0b0b10] text-white' : 'bg-white text-[#0b0b10]')}>
                            {c.resolved_at ? 'Resolved' : 'Mark resolved'}
                          </button>
                        ) : c.resolved_at ? <span className="shrink-0 pt-0.5 text-[11px] font-extrabold text-mint">Fixed</span> : null}
                      </div>
                    );
                  })}
                </div>
              </div>
            ) : isClient && isLatest && !pinMode ? (
              <p className="mx-1 mt-3 text-center text-[14px] leading-snug text-[#9a9aa3]">
                No notes on v{file.version} yet. Tap <b className="font-extrabold text-white">the pin</b>{isImage(file) ? ', then tap the design.' : ' to write one.'}
              </p>
            ) : undefined} />

          <div className={clsx('mt-2.5 grid shrink-0 gap-2', shake && !pinMode && 'm-shake')} style={{ gridTemplateColumns: 'auto 1fr 1fr' }}>
            <button type="button" aria-pressed={pinMode} aria-label={isImage(file) ? 'Pin a note' : 'Add a note'} onClick={togglePin}
              className={clsx('m-press grid size-14 place-items-center rounded-full', pinMode ? 'bg-iris' : 'bg-[#1c1c21]')}><MapPin className="size-[22px]" strokeWidth={2.2} /></button>
            {canReview ? (
              <>
                <button type="button" onClick={() => setAsking(true)} className="m-press h-14 rounded-full bg-[#1c1c21] text-[15px] font-bold">Ask for changes</button>
                <button type="button" disabled={busy === 'approved'} onClick={() => void decide('approved')} className="m-press h-14 rounded-full bg-white text-[15px] font-bold text-[#0b0b10] disabled:opacity-60">
                  {busy === 'approved' ? 'Approving…' : 'Approve'}
                </button>
              </>
            ) : isClient ? (
              <button type="button" onClick={() => setMore(true)} className="m-press col-span-2 h-14 rounded-full bg-white text-[15px] font-bold text-[#0b0b10]">{file.external_url ? 'Open the link' : 'Download'}</button>
            ) : !file.from_client && !pending && isLatest && file.review_status === 'none' ? (
              <>
                <button type="button" onClick={() => setNewVersion(true)} className="m-press h-14 rounded-full bg-[#1c1c21] text-[15px] font-bold">New version</button>
                <button type="button" disabled={busy === 'ask'} onClick={() => void askReview()} className="m-press h-14 truncate rounded-full bg-white px-3 text-[15px] font-bold text-[#0b0b10] disabled:opacity-60">Ask {who} to review</button>
              </>
            ) : (
              <button type="button" disabled={file.from_client} onClick={() => setNewVersion(true)}
                className={clsx('m-press col-span-2 h-14 truncate rounded-full px-4 text-[15px] font-bold disabled:opacity-40', open ? 'bg-[#26262b] text-[#c9c9d1]' : 'bg-white text-[#0b0b10]')}>
                {file.from_client ? 'Sent by the client' : `Upload v${(latest?.version ?? file.version) + 1}${open ? '' : ` & ask ${who}`}`}
              </button>
            )}
          </div>
          <p className={clsx('mt-2 min-h-[18px] shrink-0 text-center text-[13px]', hint ? 'text-[#ffb547]' : 'text-[#6e6e76]')}>
            {hint ?? (pinMode ? 'Tap the spot that should change' : canReview ? (mineOpen.length ? `${mineOpen.length} note${mineOpen.length === 1 ? '' : 's'} ready to send` : 'Love it? Approve. Something off? Pin a note.')
              : !isClient && open ? `${open} note${open === 1 ? '' : 's'} still open` : '')}
          </p>
        </div>
      </div>

      <PaperSheet open={writing} onClose={() => { setWriting(false); setDraft(null); }} label="Add a note" z={88}>
        <div className="flex items-center gap-2.5">
          {draft && <PinMark n={pinned.length + 1} className="!border-0 !shadow-none" />}
          <h2 className="m-display text-[24px] tracking-[-0.03em]">{draft ? 'What should change here?' : 'Add a note'}</h2>
        </div>
        <div className="mt-3 flex flex-wrap gap-1.5">
          {QUICK.map((q) => <button key={q} type="button" onClick={() => setText((t) => (t ? `${t} ${q}.` : `${q}.`))} className="m-press h-9 rounded-full bg-[#f2f2f5] px-3 text-[13px] font-bold">{q}</button>)}
        </div>
        <label className="mt-2.5 block rounded-[20px] bg-[#f4f4f7] px-4 py-3">
          <textarea rows={3} autoFocus value={text} onChange={(e) => setText(e.target.value)} placeholder="Type a note" aria-label="Note"
            className="w-full resize-none bg-transparent text-[16px] font-medium outline-none placeholder:text-[#9a9aa3]" />
        </label>
        <button type="button" disabled={!text.trim() || busy === 'pin'} onClick={() => void savePin()}
          className="m-press mt-3 h-[54px] w-full rounded-full bg-[#0b0b10] text-[16px] font-bold text-white disabled:bg-[#e4e4ea] disabled:text-[#9a9aa3]">{draft ? 'Pin it' : 'Add the note'}</button>
      </PaperSheet>

      <PaperSheet open={asking} onClose={() => setAsking(false)} label="Ask for changes" z={88}>
        <h2 className="m-display text-[26px] tracking-[-0.035em]">What should change?</h2>
        <p className="mb-3 mt-1 text-[14px] text-[#6e6e76]">{mineOpen.length ? `Your ${mineOpen.length} pinned note${mineOpen.length === 1 ? ' goes' : 's go'} with it. Add anything else here.` : `${maker || 'The team'} gets this straight away.`}</p>
        <label className="block rounded-[20px] bg-[#f4f4f7] px-4 py-3">
          <textarea rows={4} autoFocus value={askNote} onChange={(e) => setAskNote(e.target.value)} placeholder={mineOpen.length ? 'Anything else? (optional)' : 'e.g. Bigger title, our pink instead of orange'}
            className="w-full resize-none bg-transparent text-[16px] font-medium outline-none placeholder:text-[#9a9aa3]" />
        </label>
        <button type="button" disabled={busy === 'changes_requested' || (!askNote.trim() && !mineOpen.length)} onClick={() => void decide('changes_requested')}
          className="m-press mt-3 flex h-14 w-full items-center justify-center gap-2 rounded-full bg-[#0b0b10] text-[16px] font-bold text-white disabled:bg-[#e4e4ea] disabled:text-[#9a9aa3]">
          <Send className="size-4" />{busy === 'changes_requested' ? 'Sending…' : 'Send to the team'}
        </button>
      </PaperSheet>

      <Actions open={more} onClose={() => setMore(false)} file={file} isClient={isClient} onNewVersion={() => { setMore(false); setNewVersion(true); }} />
      {!isClient && <UploadSheet mode={newVersion ? (file.external_url ? 'link' : 'file') : null} project={project.data} canEdit isClient={false}
        newVersionOf={latest ?? file} onClose={() => setNewVersion(false)} onDone={(nid) => navigate(`/projects/${projectId}/files/${nid}`, { replace: true })} />}

      <Layer open={!!moment} label={moment === 'approved' ? 'Approved' : 'Changes sent'} z={80}>
        {moment === 'approved' ? (
          <div className="mx-auto flex min-h-full max-w-[480px] flex-col items-center px-6 text-center" style={{ paddingTop: 'calc(env(safe-area-inset-top) + 24px)', paddingBottom: 'calc(env(safe-area-inset-bottom) + 28px)' }}>
            <div className="relative flex flex-1 flex-col items-center justify-center">
              <Burst n={18} />
              <Thumb file={file} />
              <h1 className="m-word m-display mt-9 text-[48px]" style={{ animationDelay: '.1s' }}>Approved</h1>
              <p className="m-word mt-1 text-[16px] leading-relaxed text-[#9a9aa3]" style={{ animationDelay: '.16s' }}>The team has been told.{maker && <><br />{maker} takes it from here.</>}</p>
            </div>
            <button type="button" onClick={() => navigate(`/projects/${projectId}`)} className="m-press h-[58px] w-full rounded-[29px] bg-white text-[17px] font-bold text-[#0b0b10]">Done</button>
          </div>
        ) : (
          <div className="mx-auto flex min-h-full max-w-[480px] flex-col px-6" style={{ paddingTop: 'calc(env(safe-area-inset-top) + min(100px, 12dvh))', paddingBottom: 'calc(env(safe-area-inset-bottom) + 28px)' }}>
            <p className="m-word font-extrabold text-[#ffb547]">Changes sent</p>
            <h1 className="m-word m-display mt-2.5 text-[52px] leading-[0.95] tracking-[-0.05em]" style={{ animationDelay: '.06s' }}>
              {mineOpen.length ? `${mineOpen.length} note${mineOpen.length === 1 ? '' : 's'} on their way to ${maker || 'the team'}.` : `On its way to ${maker || 'the team'}.`}
            </h1>
            <p className="m-word mt-3.5 text-[16px] leading-relaxed text-[#9a9aa3]" style={{ animationDelay: '.12s' }}>You'll get a ping when the next version is ready to look at.</p>
            <div className="min-h-6 flex-1" />
            <button type="button" onClick={() => navigate(`/projects/${projectId}/messages`)} className="m-press h-[54px] w-full rounded-full bg-[#1c1c21] text-[16px] font-bold">Talk to the team</button>
            <button type="button" onClick={() => navigate(`/projects/${projectId}`)} className="m-press mt-2 h-[58px] w-full rounded-[29px] bg-white text-[17px] font-bold text-[#0b0b10]">Back to overview</button>
          </div>
        )}
      </Layer>
    </Floating>
  );
}

function Thumb({ file }: { file: ProjectFile }) {
  const url = useSignedUrl(isImage(file) || isVideo(file) ? file.storage_path : null);
  return (
    <div className="m-pop relative h-[210px] w-[170px] -rotate-[5deg] rounded-[22px] bg-[#f7efe4] shadow-[0_30px_70px_rgba(0,0,0,0.6)]">
      {url.data && (isImage(file) ? <img src={url.data} alt="" className="size-full rounded-[22px] object-cover" /> : <video src={`${url.data}#t=0.5`} muted playsInline className="size-full rounded-[22px] object-cover" />)}
      <span className="absolute -right-3 -top-3 grid size-[52px] place-items-center rounded-full border-4 border-black bg-mint">
        <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="#04140d" strokeWidth="3.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>
      </span>
    </div>
  );
}

/* -------------------------------------------------------------- the preview */
function Preview({ file, pins, pinNo, focus, onFocus, pinMode, draft, shake, onPlace, below }: {
  file: ProjectFile; pins: FileComment[]; pinNo: Map<number, number>; focus: number | null; onFocus: (id: number | null) => void;
  pinMode: boolean; draft: { x: number; y: number } | null; shake: boolean; onPlace: (p: { x: number; y: number }) => void; below?: React.ReactNode;
}) {
  const url = useSignedUrl(file.external_url ? null : file.storage_path);
  // The stage is all the room between the header and the buttons. An image is fitted into what's left of it
  // after the notes under it, so the notes sit right below the artwork instead of at the bottom.
  const box = useRef<HTMLDivElement>(null);
  const under = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [belowH, setBelowH] = useState(0);
  const [nat, setNat] = useState<{ w: number; h: number } | null>(null);
  useLayoutEffect(() => {
    const el = box.current, u = under.current;
    if (!el || !u) return;
    const ro = new ResizeObserver(() => { setSize({ w: el.clientWidth, h: el.clientHeight }); setBelowH(u.offsetHeight); });
    ro.observe(el); ro.observe(u);
    return () => ro.disconnect();
  }, []);
  useEffect(() => setNat(null), [file.id]);
  const room = Math.max(160, size.h - belowH);
  const fit = nat && size.w ? (() => { const k = Math.min(size.w / nat.w, room / nat.h); return { w: nat.w * k, h: nat.h * k }; })() : null;
  const image = isImage(file) && !file.external_url && !!url.data;

  let body: React.ReactNode;
  if (file.external_url) {
    const embed = embedUrl(file.external_url);
    body = embed ? <iframe src={embed} title={file.title} className="size-full bg-white" allow="fullscreen; clipboard-write" allowFullScreen />
      : <div className="grid size-full place-items-center p-6 text-center"><div><ExternalLink className="mx-auto mb-3 size-9 text-iris-soft" /><div className="font-extrabold">This one opens in its own tab</div>
        <button type="button" onClick={() => window.open(file.external_url!, '_blank', 'noopener')} className="m-press mt-4 h-11 rounded-full bg-white px-5 text-[14px] font-bold text-[#0b0b10]">Open the link</button></div></div>;
  } else if (url.isLoading) body = <div className="grid size-full place-items-center"><Spinner /></div>;
  else if (!url.data) body = <div className="grid size-full place-items-center text-[14px] text-[#9a9aa3]">Preview unavailable</div>;
  else if (isImage(file)) {
    body = (
      <div className="relative" style={fit ? { width: fit.w, height: fit.h } : { width: '100%', height: '100%' }}
        onClick={(e) => {
          if (!pinMode || (e.target as HTMLElement).closest('[data-pin]')) return;
          const r = e.currentTarget.getBoundingClientRect();
          onPlace({ x: Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)), y: Math.min(1, Math.max(0, (e.clientY - r.top) / r.height)) });
        }}>
        <img src={url.data} alt={file.title} draggable={false} onLoad={(e) => setNat({ w: e.currentTarget.naturalWidth, h: e.currentTarget.naturalHeight })}
          className={clsx('block size-full select-none rounded-[26px] object-contain transition-shadow', pinMode && 'cursor-crosshair shadow-[0_0_0_3px_#7c5cff]')} />
        {fit && pins.map((c) => (
          <button key={c.id} data-pin type="button" aria-label={`Note ${pinNo.get(c.id)}`} onClick={() => onFocus(focus === c.id ? null : c.id)}
            className={clsx('m-pop absolute -translate-x-1/2 -translate-y-full transition-transform', focus === c.id && 'z-10 scale-125', c.resolved_at && 'opacity-55')}
            style={{ left: `${c.pin_x! * 100}%`, top: `${c.pin_y! * 100}%` }}>
            <PinMark n={pinNo.get(c.id) ?? ''} color={c.resolved_at ? '#6e6e76' : '#7c5cff'} className={c.resolved_at ? undefined : 'm-ping'} />
          </button>
        ))}
        {draft && <span className="m-pop absolute -translate-x-1/2 -translate-y-full" style={{ left: `${draft.x * 100}%`, top: `${draft.y * 100}%` }}><PinMark n={pins.length + 1} className="m-ping" /></span>}
      </div>
    );
  } else if (isVideo(file)) body = <video src={url.data} controls playsInline className="size-full object-contain" />;
  else if (isPdf(file)) body = <iframe src={url.data} title={file.title} className="size-full bg-white" />;
  else body = <div className="grid size-full place-items-center p-6 text-center"><div><Download className="mx-auto mb-3 size-9 text-iris-soft" /><div className="font-extrabold">No preview for this kind of file</div><div className="mt-1 text-[14px] text-[#9a9aa3]">Use More → Download.</div></div></div>;

  return (
    <div ref={box} className="relative mt-3 flex min-h-[200px] min-w-0 flex-1 flex-col">
      {/* An image is its own rounded card (no frame); anything else gets the dark rounded panel. */}
      <div className={clsx('relative grid shrink-0 place-items-center rounded-[26px]', image ? '' : 'overflow-hidden bg-[#0e0e11] transition-shadow',
        !image && pinMode && 'shadow-[0_0_0_3px_#7c5cff]', shake && 'm-shake', !(image && fit) && 'min-h-0 flex-1')}
        style={image && fit ? { height: fit.h } : undefined}>
        {body}
        {pinMode && <span className="m-rise pointer-events-none absolute left-1/2 top-3.5 z-20 flex h-[34px] -translate-x-1/2 items-center whitespace-nowrap rounded-full bg-iris px-3.5 text-[13px] font-extrabold">Tap where the change is</span>}
      </div>
      <div ref={under} className="shrink-0">{below}</div>
    </div>
  );
}

/* ---------------------------------------------------------------- actions */
function Actions({ open, onClose, file, isClient, onNewVersion }: { open: boolean; onClose: () => void; file: ProjectFile; isClient: boolean; onNewVersion: () => void }) {
  const toast = useToast();
  const refresh = useProjectRefresh();
  const navigate = useNavigate();
  const [confirm, setConfirm] = useState(false);
  useEffect(() => { if (!open) setConfirm(false); }, [open]);
  const get = async () => {
    if (file.external_url) { window.open(file.external_url, '_blank', 'noopener'); return; }
    try { window.location.href = await downloadUrl(file.storage_path!, file.title); } catch (e) { toast({ title: (e as Error).message, tone: 'danger' }); }
  };
  const share = async (v: boolean) => {
    const { error } = await supabase.from('project_files').update({ client_visible: v }).eq('id', file.id);
    if (error) toast({ title: error.message, tone: 'danger' }); else { refresh(file.project_id); onClose(); }
  };
  const remove = async () => {
    const { error } = await supabase.from('project_files').delete().eq('id', file.id);
    if (error) { toast({ title: error.message, tone: 'danger' }); return; }
    if (file.storage_path) await supabase.storage.from('project-files').remove([file.storage_path]);
    toast({ title: 'File deleted', tone: 'success' });
    refresh(file.project_id);
    navigate(`/projects/${file.project_id}/files`, { replace: true });
  };
  const row = 'm-press flex h-14 w-full items-center gap-3 rounded-[20px] bg-[#f4f4f7] px-4 text-left text-[16px] font-bold';
  return (
    <PaperSheet open={open} onClose={onClose} label="File actions" z={88}>
      <h2 className="m-display mb-3 truncate text-[24px] tracking-[-0.03em]">{file.title}</h2>
      <div className="grid gap-1.5">
        <button type="button" onClick={() => void get()} className={row}>{file.external_url ? <ExternalLink className="size-5" /> : <Download className="size-5" />}{file.external_url ? 'Open the link' : 'Download'}</button>
        {!isClient && !file.from_client && <button type="button" onClick={onNewVersion} className={row}><UploadCloud className="size-5" />Upload a new version</button>}
        {!isClient && !file.from_client && file.review_status !== 'pending' && (
          <button type="button" onClick={() => void share(!file.client_visible)} className={row}>{file.client_visible ? <EyeOff className="size-5" /> : <Eye className="size-5" />}{file.client_visible ? 'Hide from the client' : 'Share with the client'}</button>
        )}
        {!isClient && (
          <button type="button" onClick={() => (confirm ? void remove() : setConfirm(true))} className={clsx(row, confirm ? '!bg-bad text-white' : 'text-[#d92d20]')}>
            <Trash2 className="size-5" />{confirm ? 'Tap again to delete it for good' : 'Delete'}
          </button>
        )}
      </div>
    </PaperSheet>
  );
}

