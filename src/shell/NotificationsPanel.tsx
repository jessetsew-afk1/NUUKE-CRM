/**
 * Notifications, the same for every role: in the phone look a full black page with a back button
 * and the big title; in the classic look the glass panel on the right.
 */
import { useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { AnimatePresence, motion } from 'framer-motion';
import clsx from 'clsx';
import { CheckCheck, X } from 'lucide-react';
import { useAuth } from '@/app/auth';
import { useNotifications } from '@/app/notifications';
import { Button, Floating, IconButton } from '@/ui/kit';
import { ago } from '@/lib/format';
import { useLook } from '@/m/look';
import { BackButton, Layer } from '@/m/sheet';
import { PushReminderCard } from '@/app/PushReminder';

const TONE_DOT: Record<string, string> = { info: '#0A84FF', success: '#30C46C', warning: '#FF9F0A', danger: '#FF453A', celebrate: '#7C5CFF' };

const MIDNIGHT_DOT: Record<string, string> = { info: '#7c5cff', success: '#34d3a0', warning: '#ff9f0a', danger: '#ff453a', celebrate: '#7c5cff' };

export function NotificationsPanel({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { items, unread, markAllRead, markRead } = useNotifications();
  const { profile } = useAuth();
  const empty = profile?.role === 'client' ? 'Nothing yet. New clips and messages from your team land here.' : 'Nothing yet. Alerts about your leads, shifts and wins land here.';
  const navigate = useNavigate();
  const { midnight } = useLook();
  // Escape closes it (the Midnight layer listens for itself).
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    if (!open || midnight) return;
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') close.current(); };
    document.addEventListener('keydown', k);
    return () => document.removeEventListener('keydown', k);
  }, [open, midnight]);
  const tap = (n: (typeof items)[number]) => {
    if (!n.read_at) void markRead([n.id]);
    if (n.link) { navigate(n.link); onClose(); }
  };

  // The phone look: full screen and black, a back button, the big title and the same cards as the Feed.
  if (midnight) {
    return (
      <Layer open={open} onClose={onClose} label="Notifications" z={80}>
        <div className="mx-auto h-full max-w-[560px] overflow-y-auto overscroll-contain px-4" style={{ paddingTop: 'calc(env(safe-area-inset-top) + 16px)', paddingBottom: 'calc(env(safe-area-inset-bottom) + 24px)' }}>
          <div className="flex items-center justify-between gap-3">
            <BackButton onClick={onClose} label="Close notifications" />
            {unread > 0 && (
              <button type="button" onClick={() => void markAllRead()}
                className="m-press flex h-11 items-center gap-2 rounded-full bg-[#1c1c21] px-4 text-[14px] font-bold text-white">
                <CheckCheck className="size-4" />Mark all read
              </button>
            )}
          </div>
          <h1 className="m-display m-word mx-1 mt-5 text-[40px]">Notifications</h1>
          <p className="m-word mx-1 mb-4 mt-1.5 text-[14px] font-semibold text-[#9a9aa3]" style={{ animationDelay: '.04s' }}>{unread ? `${unread} unread` : 'All caught up'}</p>
          {/* Off on this device: the same "Turn on" / "Open Settings" row as the home screens. */}
          <PushReminderCard panel className="mb-3" />
          <div className="grid gap-2">
            {items.map((n, idx) => (
              <button key={n.id} type="button" onClick={() => tap(n)}
                className="m-rise m-press flex w-full items-start gap-3.5 rounded-[24px] bg-[#121215] p-4 text-left"
                style={{ animationDelay: `${0.06 + Math.min(idx, 10) * 0.04}s` }}>
                <span className="mt-[5px] size-2.5 shrink-0 rounded-full"
                  style={{ background: n.read_at ? 'transparent' : MIDNIGHT_DOT[n.tone] ?? '#7c5cff', boxShadow: n.read_at ? 'inset 0 0 0 1.5px #3a3a42' : undefined }} />
                <span className="min-w-0 flex-1">
                  <span className={clsx('block text-[15px] leading-snug', n.read_at ? 'font-bold text-[#c4c4cc]' : 'font-extrabold text-white')}>{n.title}</span>
                  {n.body && <span className="mt-1 block text-[13px] leading-snug text-[#9a9aa3]">{n.body}</span>}
                </span>
                <span className="shrink-0 pt-px text-[12px] font-bold text-[#6e6e76]">{ago(n.created_at)}</span>
              </button>
            ))}
            {items.length === 0 && <p className="rounded-[24px] bg-[#121215] px-5 py-8 text-center text-[14px] text-[#9a9aa3]">{empty}</p>}
          </div>
        </div>
      </Layer>
    );
  }

  // Portalled to <body>: inside the sticky header it could never rise above the bottom tab bar.
  return (
    <Floating>
    <AnimatePresence>
      {open && (
        <div className="fixed inset-0 z-[80]">
          <motion.div className="absolute inset-0 bg-[var(--scrim)] backdrop-blur-[4px]" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={onClose} />
          <motion.aside
            role="dialog"
            aria-label="Notifications"
            initial={{ x: 40, opacity: 0 }}
            animate={{ x: 0, opacity: 1 }}
            exit={{ x: 40, opacity: 0 }}
            transition={{ type: 'spring', stiffness: 320, damping: 32 }}
            className="glass-strong absolute bottom-[calc(env(safe-area-inset-bottom)+0.75rem)] right-3 top-[calc(env(safe-area-inset-top)+0.75rem)] flex w-[min(420px,calc(100vw-24px))] flex-col rounded-[30px]"
          >
            <div className="flex items-center justify-between px-5 pb-3 pt-5">
              <div>
                <h2 className="text-xl font-extrabold">Notifications</h2>
                <p className="text-3 text-[13px]">{unread ? `${unread} unread` : 'All caught up'}</p>
              </div>
              <div className="flex items-center gap-1">
                {unread > 0 && (
                  <Button size="sm" variant="ghost" icon={<CheckCheck className="size-4" />} onClick={() => void markAllRead()}>Mark all read</Button>
                )}
                {/* On a phone the scrim around the panel is a sliver, so it gets a real close button. */}
                <IconButton label="Close notifications" onClick={onClose} className="-mr-2 lg:hidden"><X className="size-5" /></IconButton>
              </div>
            </div>
            <div className="scroll-y flex-1 px-3 pb-3">
              <PushReminderCard panel className="mb-2" />
              {items.length === 0 && <p className="text-3 px-3 py-10 text-center text-sm">{empty}</p>}
              {items.map((n, idx) => (
                <motion.button
                  key={n.id}
                  type="button"
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ delay: Math.min(idx, 10) * 0.025 }}
                  onClick={() => tap(n)}
                  className={clsx('flex w-full items-start gap-3 rounded-[18px] px-3 py-3 text-left hover:bg-[var(--fill)]', !n.read_at && 'bg-[var(--fill)]')}
                >
                  <span className="mt-1.5 size-2.5 shrink-0 rounded-full" style={{ background: n.read_at ? 'transparent' : TONE_DOT[n.tone] ?? '#0A84FF', boxShadow: n.read_at ? 'inset 0 0 0 1.5px var(--fill-2)' : undefined }} />
                  <span className="min-w-0 flex-1">
                    <span className="block text-[14px] font-bold leading-snug">{n.title}</span>
                    {n.body && <span className="text-2 mt-0.5 block text-[13px] leading-snug">{n.body}</span>}
                    <span className="text-3 mt-1 block text-[12px]">{ago(n.created_at)}</span>
                  </span>
                </motion.button>
              ))}
            </div>
          </motion.aside>
        </div>
      )}
    </AnimatePresence>
    </Floating>
  );
}
