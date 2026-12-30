/**
 * Notifications in Midnight: the same list as the bell in the classic top bar, in the white sheet that every
 * other phone menu uses (drag down or tap outside to close). Clients open it from the bell on Overview.
 */
import { useNavigate } from 'react-router-dom';
import clsx from 'clsx';
import { useNotifications } from '@/app/notifications';
import { ago } from '@/lib/format';
import { PaperSheet } from '@/m/sheet';

const TONE_DOT: Record<string, string> = { info: '#0a84ff', success: '#30c46c', warning: '#ff9f0a', danger: '#ff453a', celebrate: '#7c5cff' };

export function NotificationsSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { items, unread, markAllRead, markRead } = useNotifications();
  const navigate = useNavigate();
  return (
    <PaperSheet open={open} onClose={onClose} label="Notifications"
      footer={<button type="button" onClick={onClose} className="m-press h-[54px] w-full rounded-full bg-[#0b0b10] text-[16px] font-bold text-white">Done</button>}>
      <div className="flex items-end justify-between gap-3">
        <div className="min-w-0">
          <h2 className="m-display text-[28px] tracking-[-0.035em]">Notifications</h2>
          <p className="mt-0.5 text-[14px] text-[#6e6e76]">{unread ? `${unread} unread` : 'All caught up'}</p>
        </div>
        {unread > 0 && (
          <button type="button" onClick={() => void markAllRead()} className="m-press h-10 shrink-0 rounded-full bg-[#f2f2f5] px-4 text-[13px] font-extrabold">Mark all read</button>
        )}
      </div>
      <div className="mt-3 grid gap-1">
        {!items.length && <p className="rounded-[20px] bg-[#f4f4f7] px-4 py-8 text-center text-[14px] text-[#6e6e76]">Nothing yet. New work to review, messages and big moments land here.</p>}
        {items.map((n) => (
          <button key={n.id} type="button"
            onClick={() => { if (!n.read_at) void markRead([n.id]); if (n.link) { navigate(n.link); onClose(); } }}
            className={clsx('m-press flex w-full items-start gap-3 rounded-[20px] px-3.5 py-3 text-left', n.read_at ? 'hover:bg-[#f7f7f9]' : 'bg-[#f4f4f7]')}>
            <span className="mt-1.5 size-2.5 shrink-0 rounded-full"
              style={{ background: n.read_at ? 'transparent' : TONE_DOT[n.tone] ?? '#0a84ff', boxShadow: n.read_at ? 'inset 0 0 0 1.5px #d9d9df' : undefined }} />
            <span className="min-w-0 flex-1">
              <span className="block text-[15px] font-bold leading-snug">{n.title}</span>
              {n.body && <span className="mt-0.5 block text-[13px] leading-snug text-[#6e6e76]">{n.body}</span>}
              <span className="mt-1 block text-[12px] text-[#9a9aa3]">{ago(n.created_at)}</span>
            </span>
          </button>
        ))}
      </div>
    </PaperSheet>
  );
}
