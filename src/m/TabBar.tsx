/**
 * Midnight's capsule tab bar: four tabs picked for the person's job, then More with everything else.
 * The tab for where you are is a white pill; counts are red so they read at a glance.
 */
import { useMemo, useState, type ReactNode } from 'react';
import { NavLink, useLocation, useNavigate } from 'react-router-dom';
import { motion } from 'framer-motion';
import clsx from 'clsx';
import { CalendarCheck, CalendarDays, ChevronRight, FolderKanban, Headphones, Inbox, LayoutDashboard, ListChecks, MessageCircle, Mic, MoreHorizontal, Sparkles, Star, MessageSquareText, Eye } from 'lucide-react';
import { Sheet, spring } from '@/ui/kit';
import type { Role } from '@/lib/types';
import type { NavGroup, NavItem } from '@/shell/nav';
import { useLook } from './look';

const ic = (C: typeof Star) => <C className="size-[22px]" strokeWidth={2.2} />;

export interface TabContext {
  role: Role; salesLead: boolean; projectManager: boolean;
  samples?: number; chats?: number; reviews?: number; outreachDue?: number; textsToSend?: number;
  projectId?: number | null; hasChats: boolean;
}

/** The four tabs each kind of person lives in. */
export function tabsFor(c: TabContext): NavItem[] {
  // Until Chats ships, that tab holds the next most-used page instead.
  const chats = (alt: NavItem): NavItem => (c.hasChats ? { to: '/chats', label: 'Chats', icon: ic(MessageCircle), badge: c.chats } : alt);
  const samples: NavItem = { to: '/samples', label: 'Samples', icon: ic(Star), badge: c.samples, urgent: true };
  const meetings: NavItem = { to: '/sales/meetings', label: 'Meetings', icon: ic(CalendarDays) };
  switch (c.role) {
    case 'admin':
      return [{ to: '/admin', label: 'Today', icon: ic(LayoutDashboard), end: true }, samples,
        chats({ to: '/admin/meetings', label: 'Meetings', icon: ic(CalendarDays) }), { to: '/projects', label: 'Projects', icon: ic(FolderKanban), badge: c.chats }];
    case 'sales':
      return c.salesLead
        ? [{ to: '/sales', label: 'Dialer', icon: ic(Headphones), end: true }, samples, meetings, chats({ to: '/sales/leads', label: 'Leads', icon: ic(Inbox) })]
        : [{ to: '/sales', label: 'Dialer', icon: ic(Headphones), end: true }, { to: '/sales/leads', label: 'Leads', icon: ic(Inbox) }, meetings,
          chats({ to: '/sales/pipeline', label: 'Pipeline', icon: ic(ListChecks) })];
    case 'production':
      return [{ to: '/today', label: 'Today', icon: ic(CalendarCheck) }, samples, { to: '/projects', label: 'Projects', icon: ic(FolderKanban), badge: c.chats },
        chats({ to: '/work/tasks', label: 'Tasks', icon: ic(ListChecks) })];
    case 'setter':
      return [{ to: '/outreach', label: 'Today', icon: ic(Mic), end: true, badge: c.outreachDue }, { to: '/outreach/list', label: 'Prospects', icon: ic(ListChecks) },
        { to: '/sales/texts', label: 'Texts', icon: ic(MessageSquareText), badge: c.textsToSend }, { to: '/me/agent', label: 'Me', icon: ic(Sparkles) }];
    default: {
      const base = c.projectId ? `/projects/${c.projectId}` : '/portal';
      return [{ to: base, label: 'Home', icon: ic(LayoutDashboard), end: true }, { to: `${base}/files`, label: 'Reviews', icon: ic(Eye), badge: c.reviews, urgent: true },
        chats({ to: `${base}/messages`, label: 'Chat', icon: ic(MessageCircle), badge: c.chats }), { to: `${base}/board`, label: 'Progress', icon: ic(ListChecks) }];
    }
  }
}

export function MidnightTabBar({ tabs, groups, extra }: { tabs: NavItem[]; groups: NavGroup[]; extra?: ReactNode }) {
  const [more, setMore] = useState(false);
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const { setLook } = useLook();
  const taken = useMemo(() => new Set(tabs.map((t) => t.to)), [tabs]);
  const rest = groups.map((g) => ({ ...g, items: g.items.filter((i) => !taken.has(i.to)) })).filter((g) => g.items.length);
  const moreActive = rest.some((g) => g.items.some((i) => pathname === i.to || (!i.end && pathname.startsWith(i.to + '/'))));
  return (
    <>
      <nav aria-label="Main"
        className="fixed inset-x-4 z-30 grid h-[68px] grid-cols-5 rounded-[34px] bg-[rgba(28,28,33,0.82)] p-1.5 shadow-[0_18px_40px_rgba(0,0,0,0.5)] backdrop-blur-[24px] lg:inset-x-auto lg:left-1/2 lg:w-[460px] lg:-translate-x-1/2"
        style={{ bottom: 'max(14px, calc(env(safe-area-inset-bottom) + 4px))' }}>
        {tabs.map((t) => (
          <NavLink key={t.to} to={t.to} end={t.end} className="relative block">
            {({ isActive }) => <Tab item={t} active={isActive} />}
          </NavLink>
        ))}
        <button type="button" onClick={() => setMore(true)} className="relative block" aria-haspopup="dialog">
          <Tab item={{ to: '', label: 'More', icon: ic(MoreHorizontal) }} active={moreActive} />
        </button>
      </nav>
      <Sheet open={more} onClose={() => setMore(false)} title="Everything">
        <div className="grid gap-4 pb-2">
          {rest.map((g) => (
            <div key={g.label}>
              <div className="text-3 mb-1 px-3 text-[11px] font-bold uppercase tracking-[0.14em]">{g.label}</div>
              <div className="grid gap-0.5">
                {g.items.map((item) => (
                  <button key={item.to} type="button" onClick={() => { navigate(item.to); setMore(false); }}
                    className="m-press flex min-h-12 items-center gap-3 rounded-2xl px-3 text-left text-[15px] font-semibold hover:bg-[var(--fill)]">
                    <span className="text-2">{item.icon}</span><span className="flex-1">{item.label}</span>
                    {!!item.badge && <span className="grid h-5 min-w-5 place-items-center rounded-full bg-bad px-1.5 text-[11px] font-extrabold text-white">{item.badge > 99 ? '99+' : item.badge}</span>}
                    <ChevronRight className="text-3 size-4" />
                  </button>
                ))}
              </div>
            </div>
          ))}
          {extra}
          <button type="button" onClick={() => { setLook('classic'); setMore(false); }}
            className="text-3 mx-auto mt-1 text-[13px] font-semibold underline-offset-4 hover:underline">
            Use the classic look on this device
          </button>
        </div>
      </Sheet>
    </>
  );
}

function Tab({ item, active }: { item: NavItem; active: boolean }) {
  return (
    <motion.span whileTap={{ scale: 0.92 }} transition={spring}
      className={clsx('relative flex h-full flex-col items-center justify-center gap-[3px] rounded-[28px] text-[11px] font-extrabold', active ? 'text-[#0b0b10]' : 'text-[#c4c4cc]')}>
      {active && <motion.span layoutId="m-tab" transition={spring} className="absolute inset-0 rounded-[28px] bg-white" />}
      <span className="relative">{item.icon}</span>
      <span className="relative">{item.label}</span>
      {!!item.badge && (
        <span className={clsx('absolute right-[14%] top-1 grid h-[18px] min-w-[18px] place-items-center rounded-full px-[5px] text-[11px] font-extrabold text-white',
          item.urgent ? 'bg-bad' : 'bg-iris')}>{item.badge > 99 ? '99+' : item.badge}</span>
      )}
    </motion.span>
  );
}
