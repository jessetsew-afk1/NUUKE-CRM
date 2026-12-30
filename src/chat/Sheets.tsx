import { useMemo, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import clsx from 'clsx';
import { BellOff, FileText, Link2, Mic, PinOff } from 'lucide-react';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Profile } from '@/lib/types';
import { call, supabase } from '@/lib/supabase';
import { ZONES } from '@/lib/timezones';
import { sizeLabel } from '@/data/projects';
import { friendly } from '@/lib/format';
import { Picker, Sheet } from '@/ui/kit';
import { useToast } from '@/ui/toast';
import { Capsule, clockIn, firstUrl, PersonAvatar, RoleBadge, timeOf } from './bits';
import { previewOf } from './Bubble';
import {
  chatDownloadUrl, setChatState, useChatMedia, useChatUrl, usePins,
  type Attachment, type ChatMember, type ChatMessage, type ChatRef, type Receipt, type SummaryRow,
} from './data';
import { HoldButton } from './Overlays';

const db = supabase as unknown as SupabaseClient<any>;

export const MUTE_FOR: { label: string; until: () => string }[] = [
  { label: '8 hours', until: () => new Date(Date.now() + 8 * 3600_000).toISOString() },
  { label: '1 week', until: () => new Date(Date.now() + 7 * 86400_000).toISOString() },
  { label: 'Always', until: () => 'infinity' },
];

/** Mute for a while, or unmute. */
export function MuteSheet({ target, onClose }: { target: { ref: ChatRef; muted: boolean } | null; onClose: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const set = async (until: string | null) => {
    if (!target) return;
    try { await setChatState(target.ref, { muted_until: until }, qc); onClose(); } catch (e) { toast({ title: (e as Error).message, tone: 'danger' }); }
  };
  return (
    <Sheet open={!!target} onClose={onClose} title="Mute notifications" width={420}>
      <div className="grid gap-2">
        {MUTE_FOR.map((m) => (
          <button key={m.label} type="button" onClick={() => void set(m.until())} className="fill h-14 rounded-2xl px-4 text-left text-[16px] font-bold hover:bg-[var(--fill-2)]">{m.label}</button>
        ))}
        {target?.muted && <button type="button" onClick={() => void set(null)} className="h-14 rounded-2xl bg-iris/15 px-4 text-left text-[16px] font-bold text-iris">Unmute</button>}
        <p className="text-2 px-1 text-[13px]">You still hear about @mentions and replies to you.</p>
      </div>
    </Sheet>
  );
}

export function PinSheet({ open, onPick, onClose }: { open: boolean; onPick: (days: number) => void; onClose: () => void }) {
  return (
    <Sheet open={open} onClose={onClose} title="Pin for" width={420}>
      <div className="grid gap-2">
        {[[1, '24 hours'], [7, '7 days'], [30, '30 days']].map(([d, l]) => (
          <button key={d} type="button" onClick={() => onPick(Number(d))}
            className={clsx('h-14 rounded-2xl px-4 text-left text-[16px] font-bold', d === 7 ? 'bg-iris text-white' : 'fill hover:bg-[var(--fill-2)]')}>{l}</button>
        ))}
        <p className="text-2 px-1 text-[13px]">Up to 3 pins per chat. A fourth replaces the oldest.</p>
      </div>
    </Sheet>
  );
}

export function DeleteSheet({ m, admin, onConfirm, onClose }: { m: ChatMessage | null; admin: boolean; onConfirm: () => void; onClose: () => void }) {
  return (
    <Sheet open={!!m} onClose={onClose} title="Delete for everyone?" width={420}>
      <p className="text-2 mb-4 text-[14px]">“{previewOf(m)}” becomes “This message was deleted” for everyone{admin ? '' : '. You can do this for 48 hours after sending'}.</p>
      <HoldButton danger label="Hold to delete" onConfirm={onConfirm} />
    </Sheet>
  );
}

/** Long-press a reaction: who reacted, per emoji. */
export function WhoSheet({ m, emoji, people, onClose }: { m: ChatMessage | null; emoji: string | null; people: Map<string, Profile>; onClose: () => void }) {
  const groups = useMemo(() => {
    const g = new Map<string, string[]>();
    (m?.chat_reactions ?? []).forEach((r) => g.set(r.emoji, [...(g.get(r.emoji) ?? []), r.user_id]));
    return [...g.entries()];
  }, [m]);
  const [tab, setTab] = useState<string | null>(null);
  const cur = tab && groups.some(([e]) => e === tab) ? tab : emoji ?? groups[0]?.[0];
  const list = groups.find(([e]) => e === cur)?.[1] ?? [];
  return (
    <Sheet open={!!m} onClose={() => { setTab(null); onClose(); }} title="Reactions" width={420}>
      <div className="no-scrollbar mb-3 flex gap-1.5 overflow-x-auto">
        {groups.map(([e, ids]) => (
          <button key={e} type="button" onClick={() => setTab(e)} className={clsx('h-10 shrink-0 rounded-full px-3.5 text-[16px] font-bold', e === cur ? 'bg-iris text-white' : 'fill')}>{e} {ids.length}</button>
        ))}
      </div>
      <ul className="grid gap-1">
        {list.map((id) => (
          <li key={id} className="flex items-center gap-3 rounded-2xl px-1 py-1.5">
            <PersonAvatar who={people.get(id)} size={36} />
            <span className="font-bold">{people.get(id)?.full_name ?? 'Someone'}</span>
          </li>
        ))}
      </ul>
    </Sheet>
  );
}

/** Long-press → Info on your own message: who has read it, and who it reached. */
export function InfoSheet({ m, receipts, me, people, onClose }: { m: ChatMessage | null; receipts: Receipt[]; me: string; people: Map<string, Profile>; onClose: () => void }) {
  const others = receipts.filter((r) => r.user_id !== me && m);
  const read = others.filter((r) => m && r.read_id >= m.id);
  const reached = others.filter((r) => m && r.read_id < m.id && r.delivered_id >= m.id);
  const Row = ({ r, label }: { r: Receipt; label: string }) => (
    <li className="flex items-center gap-3 py-1.5">
      <PersonAvatar who={people.get(r.user_id)} size={36} />
      <span className="min-w-0 flex-1 truncate font-bold">{people.get(r.user_id)?.full_name ?? 'Someone'}</span>
      <span className="text-2 text-[12px]">{label}</span>
    </li>
  );
  return (
    <Sheet open={!!m} onClose={onClose} title="Message info" width={460}>
      <div className="fill mb-4 rounded-2xl px-4 py-3 text-[14px]">{previewOf(m)}<div className="text-3 mt-1 text-[12px]">Sent {m ? friendly(m.created_at) : ''}</div></div>
      <h3 className="mb-1 text-[13px] font-extrabold uppercase tracking-wider text-iris [.midnight_&]:normal-case [.midnight_&]:tracking-normal">Read by</h3>
      {read.length ? <ul>{read.map((r) => <Row key={r.user_id} r={r} label={r.read_at ? friendly(r.read_at) : ''} />)}</ul> : <p className="text-2 mb-2 text-[14px]">No one yet.</p>}
      <h3 className="mb-1 mt-4 text-[13px] font-extrabold uppercase tracking-wider text-[color:var(--text-2)] [.midnight_&]:normal-case [.midnight_&]:tracking-normal">Delivered to</h3>
      {reached.length ? <ul>{reached.map((r) => <Row key={r.user_id} r={r} label="Delivered" />)}</ul> : <p className="text-2 text-[14px]">{read.length ? 'Everyone it reached has read it.' : 'Not on anyone’s device yet.'}</p>}
    </Sheet>
  );
}

/* ================================================================ chat info */
type Tab = 'members' | 'media' | 'links' | 'files';

/** The group info screen: people with role badges, media / links / files, pins and notifications. */
export function ChatInfoSheet({ open, onClose, chatRef, title, subtitle, avatar, row, members, people, online, canPin, canSetZone, timezone, onJump, onImages }: {
  open: boolean; onClose: () => void; chatRef: ChatRef; title: string; subtitle: string; avatar: React.ReactNode;
  row: SummaryRow | undefined; members: ChatMember[]; people: Map<string, Profile>; online: Set<string>;
  canPin: boolean; canSetZone: boolean; timezone: string | null; onJump: (id: number) => void; onImages: (atts: Attachment[], i: number) => void;
}) {
  const qc = useQueryClient();
  const toast = useToast();
  const [tab, setTab] = useState<Tab>('members');
  const media = useChatMedia(chatRef, open && tab !== 'members');
  const pins = usePins(chatRef);
  const [mute, setMute] = useState(false);
  const pair = chatRef.kind === 'dm' && (row?.members?.length ?? 0) <= 2;

  const items = useMemo(() => {
    const ms = media.data ?? [];
    return {
      media: ms.flatMap((m) => m.attachments.filter((a) => a.kind === 'image' || a.kind === 'video')),
      links: ms.filter((m) => firstUrl(m.body)).map((m) => ({ m, url: firstUrl(m.body)! })),
      files: ms.flatMap((m) => m.attachments.filter((a) => a.kind === 'file' || a.kind === 'voice').map((a) => ({ m, a }))),
    };
  }, [media.data]);

  const notify = async (v: SummaryRow['notify']) => {
    try { await setChatState(chatRef, { notify: v }, qc); } catch (e) { toast({ title: (e as Error).message, tone: 'danger' }); }
  };
  const setZone = async (tz: string) => {
    const { error } = await db.from('projects').update({ client_timezone: tz || null }).eq('id', chatRef.id);
    if (error) toast({ title: error.message, tone: 'danger' });
    else { void qc.invalidateQueries({ queryKey: ['chat', 'summary'] }); void qc.invalidateQueries({ queryKey: ['projects'] }); }
  };
  const unpin = async (id: number) => {
    try {
      await call('chat_pin', { p_kind: chatRef.kind, p_message: id, p_on: false, p_days: 7 });
      void pins.refetch();
    } catch (e) { toast({ title: (e as Error).message, tone: 'danger' }); }
  };
  const muted = !!row?.muted_until && (row.muted_until === 'infinity' || Date.parse(row.muted_until) > Date.now());
  const tabs: { value: Tab; label: string }[] = [
    { value: 'members', label: pair ? 'About' : 'Members' }, { value: 'media', label: 'Media' }, { value: 'links', label: 'Links' }, { value: 'files', label: 'Files' },
  ];

  return (
    <Sheet open={open} onClose={onClose} width={560}>
      <div className="chat-root -mx-6 -mt-2 px-6 pb-2 !bg-transparent">
        <div className="flex flex-col items-center pt-3 text-center">
          {avatar}
          <h2 className="chat-title mt-3 text-[26px] font-extrabold leading-tight">{title}</h2>
          <p className="text-2 text-[14px]">{subtitle}</p>
        </div>

        {chatRef.kind === 'p' && (canSetZone || timezone) && (
          <div className="fill mt-5 flex items-center gap-3 rounded-2xl px-4 py-3">
            <span className="min-w-0 flex-1">
              <span className="block text-[12px] font-bold text-[color:var(--text-2)]">Client time</span>
              <span className="block font-extrabold">{clockIn(timezone) ?? 'Not set'}</span>
            </span>
            {canSetZone && (
              <Picker className="w-[170px]" value={timezone ?? ''} onChange={(v) => void setZone(v)} placeholder="Time zone"
                options={ZONES.map((z) => ({ value: z.id, label: z.label, hint: z.short }))} />
            )}
          </div>
        )}

        <div className="mt-5">
          <div className="mb-2 text-[12px] font-extrabold uppercase tracking-wider text-[color:var(--text-2)] [.midnight_&]:normal-case [.midnight_&]:tracking-normal">Notifications</div>
          <Capsule value={row?.notify ?? 'all'} onChange={(v) => void notify(v)}
            options={pair ? [{ value: 'all', label: 'All' }, { value: 'none', label: 'Off' }] : [{ value: 'all', label: 'All' }, { value: 'mentions', label: 'Mentions' }, { value: 'none', label: 'Off' }]} />
          <button type="button" onClick={() => setMute(true)} className="fill mt-2 flex h-12 w-full items-center gap-3 rounded-2xl px-4 text-left font-bold hover:bg-[var(--fill-2)]">
            <BellOff className="size-5 text-[color:var(--text-2)]" />
            <span className="flex-1">{muted ? `Muted${row?.muted_until === 'infinity' ? '' : ` until ${friendly(row?.muted_until)}`}` : 'Mute…'}</span>
          </button>
        </div>

        {(pins.data?.length ?? 0) > 0 && (
          <div className="mt-5">
            <div className="mb-2 text-[12px] font-extrabold uppercase tracking-wider text-[color:var(--text-2)] [.midnight_&]:normal-case [.midnight_&]:tracking-normal">Pinned</div>
            <ul className="grid gap-1.5">
              {pins.data!.map((p) => (
                <li key={p.id} className="fill flex items-center gap-3 rounded-2xl px-3 py-2">
                  <button type="button" onClick={() => { onClose(); onJump(p.message.id); }} className="min-w-0 flex-1 text-left">
                    <span className="block truncate text-[14px] font-bold">{previewOf(p.message)}</span>
                    <span className="text-2 block text-[12px]">{people.get(p.message.author_id)?.full_name ?? 'Someone'}{p.expires_at ? ` · until ${friendly(p.expires_at)}` : ''}</span>
                  </button>
                  {canPin && <button type="button" aria-label="Unpin" onClick={() => void unpin(p.message.id)} className="grid size-9 place-items-center rounded-full hover:bg-[var(--fill-2)]"><PinOff className="size-4" /></button>}
                </li>
              ))}
            </ul>
          </div>
        )}

        <div className="mt-5"><Capsule value={tab} onChange={setTab} options={tabs} /></div>

        <div className="mt-3 min-h-[160px]">
          {tab === 'members' && (
            <ul className="grid gap-1">
              {members.map((m) => (
                <li key={m.id} className="flex items-center gap-3 rounded-2xl px-1 py-1.5">
                  <PersonAvatar who={m.profile} size={40} online={online.has(m.id)} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-bold">{m.name}</span>
                    {!m.member && <span className="text-3 block text-[12px]">Can see this chat</span>}
                  </span>
                  <RoleBadge badge={m.badge} />
                </li>
              ))}
            </ul>
          )}
          {tab !== 'members' && media.isLoading && <div className="skeleton h-32" />}
          {tab === 'media' && !media.isLoading && (
            items.media.length ? (
              <div className="grid grid-cols-3 gap-1">
                {items.media.map((a, i) => <Thumb key={a.path} att={a} onClick={() => onImages(items.media.filter((x) => x.kind === 'image'), Math.max(0, items.media.filter((x) => x.kind === 'image').indexOf(a)))} index={i} />)}
              </div>
            ) : <p className="text-2 py-8 text-center text-[14px]">No photos or videos yet.</p>
          )}
          {tab === 'links' && !media.isLoading && (
            items.links.length ? (
              <ul className="grid gap-1.5">
                {items.links.map(({ m, url }) => (
                  <li key={m.id}>
                    <a href={url} target="_blank" rel="noreferrer noopener" className="fill flex items-center gap-3 rounded-2xl px-3 py-2.5">
                      <Link2 className="size-4 shrink-0 text-iris" />
                      <span className="min-w-0 flex-1"><span className="block truncate text-[14px] font-bold">{url.replace(/^https?:\/\/(www\.)?/, '')}</span>
                        <span className="text-2 block text-[12px]">{people.get(m.author_id)?.full_name} · {friendly(m.created_at)}</span></span>
                    </a>
                  </li>
                ))}
              </ul>
            ) : <p className="text-2 py-8 text-center text-[14px]">No links yet.</p>
          )}
          {tab === 'files' && !media.isLoading && (
            items.files.length ? (
              <ul className="grid gap-1.5">
                {items.files.map(({ m, a }) => (
                  <li key={a.path}>
                    <button type="button" onClick={async () => { try { window.open(await chatDownloadUrl(a.path, a.name), '_blank', 'noopener'); } catch (e) { toast({ title: (e as Error).message, tone: 'danger' }); } }}
                      className="fill flex w-full items-center gap-3 rounded-2xl px-3 py-2.5 text-left">
                      {a.kind === 'voice' ? <Mic className="size-4 shrink-0 text-iris" /> : <FileText className="size-4 shrink-0 text-iris" />}
                      <span className="min-w-0 flex-1"><span className="block truncate text-[14px] font-bold">{a.kind === 'voice' ? 'Voice message' : a.name}</span>
                        <span className="text-2 block text-[12px]">{sizeLabel(a.size)} · {people.get(m.author_id)?.full_name} · {timeOf(m.created_at)}</span></span>
                    </button>
                  </li>
                ))}
              </ul>
            ) : <p className="text-2 py-8 text-center text-[14px]">No files yet.</p>
          )}
        </div>
      </div>
      <MuteSheet target={mute ? { ref: chatRef, muted } : null} onClose={() => setMute(false)} />
    </Sheet>
  );
}

function Thumb({ att, onClick, index }: { att: Attachment; onClick: () => void; index: number }) {
  const url = useChatUrl(att.path);
  return (
    <button type="button" onClick={att.kind === 'image' ? onClick : undefined} className="relative aspect-square overflow-hidden rounded-xl bg-[var(--fill-2)]" aria-label={`Media ${index + 1}`}>
      {url.data && (att.kind === 'image' ? <img src={url.data} alt="" loading="lazy" className="size-full object-cover" /> : <video src={url.data} controls playsInline preload="metadata" className="size-full object-cover" />)}
    </button>
  );
}
