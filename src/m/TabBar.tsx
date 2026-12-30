/**
 * Midnight's capsule tab bar: four tabs picked for the person's job, then More with everything else.
 * The tab for where you are is a white pill; counts are red so they read at a glance.
 */
import { useMemo, useState, type ReactNode } from 'react';
import { NavLink, useLocation, useNavigate } from 'react-router-dom';
import { motion } from 'framer-motion';
import clsx from 'clsx';
import { CalendarCheck, CalendarDays, ChartNoAxesColumn, ChevronRight, FolderKanban, Headphones, House, Inbox, LayoutDashboard, ListChecks, MessageCircle, Mic, MoreHorizontal, Sparkles, SquarePlay, Star, MessageSquareText } from 'lucide-react';
import { spring } from '@/ui/kit';
import { PaperSheet } from './sheet';
import type { Role } from '@/lib/types';
import type { NavGroup, NavItem } from '@/shell/nav';
import { useLook } from './look';

const ic = (C: typeof Star) => <C className="size-[22px]" strokeWidth={2.2} />;

export interface TabContext {
  role: Role; salesLead: boolean; projectManager: boolean;
  samples?: number; chats?: number; reviews?: number; outreachDue?: number; textsToSend?: number;
  /** Unread project messages, for the Projects tab (not the same thing as unread chats). */
  projects?: number;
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
        chats({ to: '/admin/meetings', label: 'Meetings', icon: ic(CalendarDays) }), { to: '/projects', label: 'Projects', icon: ic(FolderKanban), badge: c.projects }];
    case 'sales':
      return c.salesLead
        ? [{ to: '/sales', label: 'Dialer', icon: ic(Headphones), end: true }, samples, meetings, chats({ to: '/sales/leads', label: 'Leads', icon: ic(Inbox) })]
        : [{ to: '/sales', label: 'Dialer', icon: ic(Headphones), end: true }, { to: '/sales/leads', label: 'Leads', icon: ic(Inbox) }, meetings,
          chats({ to: '/sales/pipeline', label: 'Pipeline', icon: ic(ListChecks) })];
    case 'production':
      return [{ to: '/today', label: 'Today', icon: ic(CalendarCheck) }, samples, { to: '/projects', label: 'Projects', icon: ic(FolderKanban), badge: c.projects },
        chats({ to: '/work/tasks', label: 'Tasks', icon: ic(ListChecks) })];
    case 'setter':
      return [{ to: '/outreach', label: 'Today', icon: ic(Mic), end: true, badge: c.outreachDue }, { to: '/outreach/list', label: 'Prospects', icon: ic(ListChecks) },
        { to: '/sales/texts', label: 'Texts', icon: ic(MessageSquareText), badge: c.textsToSend }, { to: '/me/agent', label: 'Me', icon: ic(Sparkles) }];
    default: {
      // Clients: their project's four places, as in the designs. Everything else is on Overview's menu.
      const base = c.projectId ? `/projects/${c.projectId}` : '/portal';
      return [{ to: base, label: 'Overview', icon: ic(House), end: true }, { to: `${base}/files`, label: 'Reviews', icon: ic(SquarePlay), badge: c.reviews, urgent: true },
        { to: `${base}/board`, label: 'Progress', icon: ic(ChartNoAxesColumn) }, { to: `${base}/messages`, label: 'Messages', icon: ic(MessageCircle), badge: c.chats, urgent: true }];
    }
  }
}

export function MidnightTabBar({ tabs, groups, extra, more: hasMore = true }: { tabs: NavItem[]; groups: NavGroup[]; extra?: ReactNode; more?: boolean }) {
  const [more, setMore] = useState(false);
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const { setLook } = useLook();
  const taken = useMemo(() => new Set(tabs.map((t) => t.to)), [tabs]);
  const rest = groups.map((g) => ({ ...g, items: g.items.filter((i) => !taken.has(i.to)) })).filter((g) => g.items.length);
  const moreActive = rest.some((g) => g.items.some((i) => pathname === i.to || (!i.end && pathname.startsWith(i.to + '/'))));
  // Nothing left past the four tabs (setters): no More tab, and the four share the bar.
  const showMore = hasMore && (rest.length > 0 || !!extra);
  return (
    <>
      <nav aria-label="Main"
        className={clsx('fixed inset-x-4 z-30 grid h-[68px] rounded-[34px] bg-[rgba(28,28,33,0.82)] p-1.5 shadow-[0_18px_40px_rgba(0,0,0,0.5)] backdrop-blur-[24px] lg:inset-x-auto lg:left-1/2 lg:w-[460px] lg:-translate-x-1/2',
          showMore ? 'grid-cols-5' : 'grid-cols-4')}
        style={{ bottom: 'max(14px, calc(env(safe-area-inset-bottom) + 4px))' }}>
        {tabs.map((t) => (
          <NavLink key={t.to} to={t.to} end={t.end} className="relative block">
            {({ isActive }) => <Tab item={t} active={isActive} />}
          </NavLink>
        ))}
        {showMore && (
          <button type="button" onClick={() => setMore(true)} className="relative block" aria-haspopup="dialog">
            <Tab item={{ to: '', label: 'More', icon: ic(MoreHorizontal) }} active={moreActive} />
          </button>
        )}
      </nav>
      {showMore && (
        <PaperSheet open={more} onClose={() => setMore(false)} label="Everything">
          <EverythingList groups={rest} onGo={(to) => { navigate(to); setMore(false); }} />
          {extra}
          <button type="button" onClick={() => { setLook('classic'); setMore(false); }}
            className="mx-auto mt-3 block text-[13px] font-semibold text-[#6e6e76] underline-offset-4 hover:underline">
            Use the classic look on this device
          </button>
        </PaperSheet>
      )}
    </>
  );
}

/** The white "Everything" list: sentence-case group titles, one row per page, red counts. */
export function EverythingList({ groups, onGo, title = 'Everything' }: { groups: NavGroup[]; onGo: (to: string) => void; title?: string }) {
  return (
    <div className="pt-1">
      <h2 className="m-display mb-2 text-[28px]">{title}</h2>
      <div className="grid gap-4">
        {groups.map((g) => (
          <div key={g.label}>
            <div className="mb-1 px-3 text-[13px] font-extrabold text-[#6e6e76]">{g.label}</div>
            <div className="grid gap-0.5">
              {g.items.map((item) => (
                <button key={item.to} type="button" onClick={() => onGo(item.to)}
                  className="m-press flex min-h-12 items-center gap-3 rounded-2xl px-3 text-left text-[15px] font-bold text-[#0b0b10] hover:bg-[#f2f2f5]">
                  <span className="text-[#6e6e76] [&_svg]:size-5">{item.icon}</span><span className="flex-1">{item.label}</span>
                  {!!item.badge && <span className="grid h-5 min-w-5 place-items-center rounded-full bg-bad px-1.5 text-[11px] font-extrabold text-white">{item.badge > 99 ? '99+' : item.badge}</span>}
                  <ChevronRight className="size-4 text-[#9a9aa3]" />
                </button>
              ))}
            </div>
          </div>
        ))}
      </div>
    </div>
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
          'bg-bad')}>{item.badge > 99 ? '99+' : item.badge}</span>
      )}
    </motion.span>
  );
}
