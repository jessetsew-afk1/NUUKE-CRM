import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Link, NavLink, useLocation, useNavigate } from 'react-router-dom';
import { AnimatePresence, motion } from 'framer-motion';
import clsx from 'clsx';
import {
  AlertTriangle, ChevronRight, Coffee, LogOut, UserX, MoreHorizontal, Moon, Play, Search, Shirt, Smartphone, Snowflake, Sun, Wallet,
} from 'lucide-react';
import { STAFF_ROLES, useAuth } from '@/app/auth';
import { useAttendance, useLiveClock } from '@/app/attendance';
import { useNotifications } from '@/app/notifications';
import { useTheme } from '@/app/theme';
import { useToday } from '@/data/sales';
import { Agent } from '@/agent/Agent';
import { Button, IconButton, ProgressBar, Sheet, spring, useClickOutside } from '@/ui/kit';
import { useToast } from '@/ui/toast';
import { clock, duration, firstName, greeting, time } from '@/lib/format';
import { defaultProject, usePendingReviews, useProjects, useUnread, useCurrentProject } from '@/data/projects';
import { ReviewDot } from '@/projects/bits';
import { ErrorBoundary } from '@/app/recovery';
import { navFor, type NavItem } from './nav';
import { useVaultStatus } from '@/data/vault';
import { gamesNeedingMe, useMyGames } from '@/data/games';
import { useCanTakePayments, useDecideCount } from '@/data/payments';
import { dueCount, useProspects } from '@/data/outreach';
import { useSettings } from '@/data/common';
import { useTextKit } from '@/data/textKit';
import { useCountdownWatch, useSampleBadge } from '@/samples/data';
import { useReplyBadge } from '@/samples/openReplies';
import { useApplyLook, useLook } from '@/m/look';
import { MidnightTabBar, tabsFor } from '@/m/TabBar';
import { useWidgetSync } from '@/app/widgets';
import { useChatBadge } from '@/chat';
import { Logo } from './Logo';
import { NotificationsPanel } from './NotificationsPanel';
import { useSnowLedge, useSnowSwitch } from '@/xmas/SnowLayer';
import { useMyDay } from '@/data/work';
import { isDue, useMyInvoices } from '@/data/invoices';
import { MidnightBreak, MidnightGate, MidnightOn, MidnightShiftPill, type Peek } from '@/m/prod/Shift';
import { groupOf } from '@/m/prod/day';
import { localISO } from '@/lib/format';
// First-run onboarding and Search: the phone look's (src/m/Onboarding.tsx, src/m/Search.tsx) and the classic
// look's faces of them (the notifications card in Onboarding.tsx, the glass palette in ./SearchPanel.tsx).
import { FirstRun, useReportShiftGate } from '@/m/Onboarding';
import { SearchButton } from '@/m/Search';
import { SearchField, SearchPanel, useCanSearch, useSearchShortcut } from './SearchPanel';
import { FaceIdRow, FaceIdSetupHost } from '@/app/FaceIdRow';
import { PushBell, PushReminderHost, usePushBellLabel } from '@/app/PushReminder';

const ROLE_LABEL = { admin: 'Admin', sales: 'Sales', production: 'Production', client: 'Client', setter: 'Appointment setter' } as const;

export function Shell({ children }: { children: ReactNode }) {
  const { profile } = useAuth();
  const location = useLocation();
  const role = profile!.role;
  // Salespeople only see the projects they are on, so this is cheap for them too.
  const projects = useProjects();
  const pending = usePendingReviews(role === 'client');
  const onProjects = (projects.data ?? []).filter((p) => !p.archived_at).length;
  const unread = useUnread(role !== 'sales' || onProjects > 0);
  const [current] = useCurrentProject();
  const projectId = defaultProject(projects.data, pending.data, current)?.id ?? null;
  const reviews = (pending.data ?? []).filter((f) => f.project_id === projectId).length;
  const unreadCount = (unread.data ?? []).reduce((s, u) => s + (role !== 'client' || u.project_id === projectId ? Number(u.unread) : 0), 0);
  const techManager = !!profile?.is_technical_manager;
  const myGames = useMyGames(STAFF_ROLES.includes(role));
  const need = gamesNeedingMe(myGames.data, profile?.id);
  const games = need.invites + need.myTurn;
  const payments = !!useCanTakePayments().data;
  const payDecide = useDecideCount(payments).data ?? 0;
  const settings = useSettings();
  const outreach = role === 'sales' && !!profile?.id && settings.data?.outreach_closer_id === profile.id;
  const prospects = useProspects(role === 'setter');
  const outreachDue = role === 'setter' ? dueCount(prospects.data) : 0;
  const kit = useTextKit(role === 'sales' || role === 'admin' || role === 'setter').data ?? [];
  const texts = kit.length > 0;
  const textsToSend = role === 'sales' || role === 'setter' ? kit.filter((t) => t.status === 'to_text').length : 0;
  const vault = !!useVaultStatus(role === 'admin').data?.owner;
  const clips = useSampleBadge(role === 'admin' || role === 'production' || !!profile?.is_project_manager || (role === 'sales' && !!profile?.is_sales_lead), profile?.id).data ?? 0;
  const replies = useReplyBadge(role === 'admin' || role === 'sales', profile?.id, role === 'admin').data ?? 0;
  const chatCount = useChatBadge();
  const invoicesDue = (useMyInvoices(role === 'client').data ?? []).filter(isDue).length;
  const groups = useMemo(() => navFor(role, { projectId, reviews, unread: unreadCount, techManager, games, projects: onProjects, payments, payDecide, outreach, outreachDue, texts, textsToSend, salesLead: !!profile?.is_sales_lead, vault, clips, replies, chats: chatCount, invoices: invoicesDue }),
    [role, projectId, reviews, unreadCount, techManager, games, onProjects, payments, payDecide, outreach, outreachDue, texts, textsToSend, profile?.is_sales_lead, vault, clips, replies, chatCount, invoicesDue]);

  const { midnight } = useLook();
  useApplyLook(midnight);
  useWidgetSync(profile?.id);
  useCountdownWatch(profile?.id);
  const tabs = useMemo(() => tabsFor({
    role, salesLead: !!profile?.is_sales_lead, projectManager: !!profile?.is_project_manager, samples: clips, chats: chatCount,
    projects: unreadCount, reviews, outreachDue, textsToSend, projectId, hasChats: role !== 'setter',
  }), [role, profile?.is_sales_lead, profile?.is_project_manager, clips, chatCount, unreadCount, reviews, outreachDue, textsToSend, projectId]);

  return (
    <div className="relative z-10 min-h-dvh">
      {!midnight && <Sidebar groups={groups} />}
      <div className={midnight ? '' : 'lg:pl-[288px]'}>
        {/* Clients in the phone look get their project's own top row (Overview), as in the designs. */}
        {midnight && role === 'client' ? <><StatusBarStrip /><div aria-hidden style={{ height: 'calc(env(safe-area-inset-top) + 18px)' }} /></> : <TopBar midnight={midnight} />}
        <SignOutReminder />
        <ReplyBanner n={replies} admin={role === 'admin'} />
        <main className={clsx('mx-auto w-full max-w-[1440px] px-4 pb-32 pt-0 sm:px-6 lg:px-8 lg:pt-2', !midnight && 'lg:pb-12')}>
          <motion.div
            key={location.pathname}
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.35, ease: [0.32, 0.72, 0, 1] }}
          >
            {/* One page failing never takes the menu or the rest of the app down with it. */}
            <ErrorBoundary key={location.pathname}>{children}</ErrorBoundary>
          </motion.div>
        </main>
      </div>
      {/* Clients move around with their project's own Home / Chat / Files tabs, so no second bar (classic look). */}
      {midnight ? <MidnightTabBar tabs={tabs} groups={groups} more={role !== 'client'} /> : role !== 'client' && <TabBar groups={groups} />}
      <ShiftGate />
      <FaceIdSetupHost />
      {role !== 'client' && <FirstRun />}
      {/* Keeps asking until notifications are on for this device (after the gate and the first run). */}
      <PushReminderHost />
    </div>
  );
}

/* ================================================================= sidebar */
function Sidebar({ groups }: { groups: ReturnType<typeof navFor> }) {
  return (
    <aside className="glass fixed inset-y-4 left-4 z-30 hidden w-[256px] flex-col rounded-[30px] p-3 lg:flex">
      <div className="flex items-center gap-2.5 px-3 pb-5 pt-3">
        <Logo />
      </div>
      <nav className="scroll-y no-scrollbar -mx-1 flex-1 px-1">
        {groups.map((g) => (
          <div key={g.label} className="mb-5">
            <div className="text-3 mb-1.5 px-3 text-[11px] font-bold uppercase tracking-[0.14em] [.midnight_&]:normal-case [.midnight_&]:tracking-normal">{g.label}</div>
            {g.items.map((item) => <SideLink key={item.to} item={item} />)}
          </div>
        ))}
      </nav>
      <UserCard />
    </aside>
  );
}

function SideLink({ item }: { item: NavItem }) {
  return (
    <NavLink to={item.to} end={item.end} className="relative block">
      {({ isActive }) => (
        <motion.div
          whileTap={{ scale: 0.97 }}
          transition={spring}
          className={clsx(
            'relative flex h-10 items-center gap-3 rounded-[14px] px-3 text-[14px] font-semibold transition-colors',
            isActive ? 'text-[color:var(--btn-text)]' : 'text-2 hover:bg-[var(--fill)] hover:text-[color:var(--text)]',
          )}
        >
          {isActive && (
            <motion.span
              layoutId="side-active"
              transition={spring}
              className="absolute inset-0 rounded-[14px] bg-[var(--btn)] shadow-[0_8px_20px_-8px_rgba(11,11,16,0.5)]"
            />
          )}
          <span className="relative">{item.icon}</span>
          <span className="relative flex-1">{item.label}</span>
          <NavBadge item={item} />
        </motion.div>
      )}
    </NavLink>
  );
}

function NavBadge({ item, small }: { item: NavItem; small?: boolean }) {
  if (!item.badge) return null;
  if (item.urgent) return <ReviewDot size={small ? 'sm' : 'md'} count={item.badge} className="relative" />;
  return (
    <span className={clsx('relative grid min-w-[18px] place-items-center rounded-full bg-iris px-1 text-[10px] font-bold leading-[18px] text-white', small && 'scale-90')}>
      {item.badge > 99 ? '99+' : item.badge}
    </span>
  );
}

function UserCard() {
  const { profile, agent } = useAuth();
  const { state } = useAttendance();
  const [open, setOpen] = useState(false);
  const ref = useClickOutside<HTMLDivElement>(() => setOpen(false), open);
  const mood = state?.on_break ? 'sleepy' : 'idle';
  return (
    <div ref={ref} className="relative">
      <AnimatePresence>{open && <UserMenu onClose={() => setOpen(false)} placement="up" />}</AnimatePresence>
      <motion.button
        whileTap={{ scale: 0.98 }}
        onClick={() => setOpen((o) => !o)}
        className="fill flex w-full items-center gap-3 rounded-[20px] p-2 pr-3 text-left hover:bg-[var(--fill-2)]"
      >
        <div className="relative">
          <Agent config={agent} size={44} mood={mood} />
          <StatusDot />
        </div>
        <div className="min-w-0 flex-1">
          <div className="truncate text-[14px] font-bold">{profile?.full_name}</div>
          <div className="text-3 truncate text-[12px]">{profile?.title ?? ROLE_LABEL[profile!.role]}</div>
        </div>
        <MoreHorizontal className="text-3 size-4" />
      </motion.button>
    </div>
  );
}

function StatusDot() {
  const { tracksAttendance } = useAuth();
  const { state } = useAttendance();
  if (!tracksAttendance || !state) return null;
  const c = state.on_break ? '#FF9F0A' : state.clocked_in ? '#30C46C' : '#8E8AA0';
  return (
    <span className="absolute -bottom-0.5 -right-0.5 grid size-4 place-items-center rounded-full bg-[var(--canvas)]">
      <span className="size-2.5 rounded-full" style={{ background: c, boxShadow: `0 0 8px ${c}` }} />
    </span>
  );
}

function UserMenu({ onClose, placement }: { onClose: () => void; placement: 'up' | 'down' }) {
  const { profile, signOut } = useAuth();
  const { theme, toggle } = useTheme();
  const { midnight, setLook } = useLook();
  const snow = useSnowSwitch();
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);
  const go = (to: string) => { navigate(to); onClose(); };
  return (
    <motion.div
      initial={{ opacity: 0, y: placement === 'up' ? 8 : -8, scale: 0.96 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={{ opacity: 0, y: placement === 'up' ? 8 : -8, scale: 0.96 }}
      transition={{ duration: 0.18 }}
      className={clsx(
        // Nearly solid: inside the glass pill its own blur can't reach the page, so see-through glass showed text behind it.
        'glass-strong absolute z-50 w-[240px] rounded-[22px] !bg-[color-mix(in_srgb,var(--glass-strong)_35%,var(--canvas))] p-1.5 shadow-2xl',
        placement === 'up' ? 'bottom-[calc(100%+8px)] left-0 origin-bottom-left' : 'right-0 top-[calc(100%+8px)] origin-top-right',
      )}
    >
      <MenuItem icon={<Shirt className="size-4" />} onClick={() => go('/me/agent')}>Dress up my agent</MenuItem>
      {profile && STAFF_ROLES.includes(profile.role) && <MenuItem icon={<Wallet className="size-4" />} onClick={() => go('/me/pay')}>Pay & attendance</MenuItem>}
      {!midnight && (
        <MenuItem icon={theme === 'dark' ? <Sun className="size-4" /> : <Moon className="size-4" />} onClick={toggle}>
          {theme === 'dark' ? 'Light mode' : 'Dark mode'}
        </MenuItem>
      )}
      <MenuItem icon={<Smartphone className="size-4" />} onClick={() => { setLook(midnight ? 'classic' : 'midnight'); onClose(); }}>
        {midnight ? 'Classic look' : 'Phone app look'}
      </MenuItem>
      {snow.available && (
        <MenuItem icon={<Snowflake className="size-4" />} onClick={() => snow.set(!snow.on)}>
          {snow.on ? 'Turn off snow' : 'Let it snow'}
        </MenuItem>
      )}
      <FaceIdRow onDone={onClose} iconClass="size-4"
        className="flex w-full items-center gap-3 rounded-[14px] px-3 py-2.5 text-left text-[14px] font-semibold hover:bg-[var(--fill-2)]" />
      {profile?.role === 'client' && (
        <MenuItem icon={<UserX className="size-4" />} onClick={() => { window.location.href = 'mailto:billing@nuuke.us?subject=Please%20delete%20my%20NUUKE%20account'; }}>
          Delete my account
        </MenuItem>
      )}
      <div className="hairline my-1 border-t" />
      <MenuItem
        icon={<LogOut className="size-4" />}
        danger
        onClick={async () => { setBusy(true); await signOut(); }}
      >
        {busy ? 'Signing out…' : profile?.role === 'sales' || profile?.role === 'production' ? 'Sign out & end shift' : 'Sign out'}
      </MenuItem>
    </motion.div>
  );
}

function MenuItem({ children, icon, onClick, danger }: { children: ReactNode; icon: ReactNode; onClick: () => void; danger?: boolean }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={clsx('flex w-full items-center gap-3 rounded-[14px] px-3 py-2.5 text-left text-[14px] font-semibold hover:bg-[var(--fill-2)]', danger && 'text-bad')}
    >
      {icon}
      {children}
    </button>
  );
}

/* ================================================================== top bar */
/** Whether the page has scrolled at all: bars go from clear to frosted once content runs under them. */
function useScrolled() {
  const [scrolled, setScrolled] = useState(false);
  useEffect(() => {
    const on = () => setScrolled((window.scrollY || document.scrollingElement?.scrollTop || 0) > 4);
    on();
    window.addEventListener('scroll', on, { passive: true });
    return () => window.removeEventListener('scroll', on);
  }, []);
  return scrolled;
}

/**
 * Clients in the phone look have no top bar, so this keeps the iPhone's clock and Dynamic Island
 * clear: a strip the height of the status bar in the canvas colour, frosted like the top bar once
 * the page scrolls under it.
 */
function StatusBarStrip() {
  const scrolled = useScrolled();
  return (
    <div aria-hidden style={{ height: 'env(safe-area-inset-top)' }}
      className={clsx('pointer-events-none fixed inset-x-0 top-0 z-20 transition-[background-color,backdrop-filter] duration-300',
        scrolled ? 'bg-[color-mix(in_srgb,var(--canvas)_80%,transparent)] backdrop-blur-xl' : 'bg-[var(--canvas)]')} />
  );
}

function TopBar({ midnight }: { midnight: boolean }) {
  const { profile, agent } = useAuth();
  const { unread } = useNotifications();
  const bellLabel = usePushBellLabel('Notifications');
  const [panel, setPanel] = useState(false);
  const [menu, setMenu] = useState(false);
  const ref = useClickOutside<HTMLDivElement>(() => setMenu(false), menu);
  // The classic look's Search: the field on the left (an icon next to the bell on narrow screens) and ⌘K / Ctrl+K.
  const [search, setSearch] = useState(false);
  const classicSearch = useCanSearch() && !midnight;
  useSearchShortcut(() => setSearch((o) => !o), classicSearch);
  // Like an iOS navigation bar: clear at the top of the page, frosted once content scrolls under it
  // (and under the clock in the iPhone app), so nothing ever shows through the logo and buttons.
  const scrolled = useScrolled();

  return (
    <header className={clsx('sticky top-0 z-20 px-4 pb-3 pt-[calc(env(safe-area-inset-top)+1rem)] transition-[background-color,backdrop-filter,box-shadow] duration-300 sm:px-6 lg:px-8 lg:pb-0',
      scrolled && 'bg-[color-mix(in_srgb,var(--canvas)_80%,transparent)] shadow-[0_1px_0_var(--hairline)] backdrop-blur-xl lg:bg-transparent lg:shadow-none lg:backdrop-blur-none')}>
      <div className="mx-auto flex max-w-[1440px] items-center gap-2">
        <div className={midnight ? '' : 'lg:hidden'}><Logo /></div>
        {classicSearch && <SearchField onOpen={() => setSearch(true)} />}
        <div className="flex-1" />
        {profile?.role === 'sales' && <DialProgressPill />}
        <ShiftPill />
        {midnight && <SearchButton />}
        <div className="glass flex items-center gap-1 rounded-[18px] p-1">
          {classicSearch && (
            <IconButton label="Search" className="md:hidden" onClick={() => setSearch(true)}><Search className="size-[19px]" /></IconButton>
          )}
          <IconButton label={bellLabel} badge={unread} onClick={() => setPanel(true)}>
            <PushBell />
          </IconButton>
          <div ref={ref} className={clsx('relative', !midnight && 'lg:hidden')}>
            <button type="button" onClick={() => setMenu((m) => !m)} className="block rounded-full" aria-label="Your menu">
              <Agent config={agent} size={38} animated={false} />
            </button>
            <AnimatePresence>{menu && <UserMenu onClose={() => setMenu(false)} placement="down" />}</AnimatePresence>
          </div>
        </div>
      </div>
      <NotificationsPanel open={panel} onClose={() => setPanel(false)} />
      {classicSearch && <SearchPanel open={search} onClose={() => setSearch(false)} />}
    </header>
  );
}

function DialProgressPill() {
  const { data } = useToday();
  const navigate = useNavigate();
  if (!data) return null;
  const done = data.dials >= data.target;
  return (
    <motion.button
      whileTap={{ scale: 0.97 }}
      onClick={() => navigate('/sales')}
      className="glass hidden h-12 items-center gap-3 rounded-[18px] px-4 md:flex"
      title="Numbers dialled today"
    >
      <div className="text-left">
        <div className="text-3 text-[10px] font-bold uppercase tracking-wider [.midnight_&]:normal-case [.midnight_&]:tracking-normal">Dialled today</div>
        <div className="tabular text-[14px] font-extrabold leading-tight">
          {data.dials}<span className="text-3 font-semibold"> / {data.target}</span>
        </div>
      </div>
      <ProgressBar value={data.dials} max={data.target} className="w-24" height={7} glow={!done} />
    </motion.button>
  );
}

function ShiftPill() {
  const { tracksAttendance } = useAuth();
  const { state, fetchedAt, startBreak, endBreak } = useAttendance();
  const live = useLiveClock(state, fetchedAt);
  const toast = useToast();
  const { midnight } = useLook();
  const navigate = useNavigate();
  // Midnight: the break takes the whole screen until it's hidden; it comes back with the next break.
  const [hidden, setHidden] = useState(false);
  useEffect(() => { if (!state?.on_break) setHidden(false); }, [state?.on_break]);
  if (!tracksAttendance || !state?.clocked_in) return null;

  const allowance = state.break_allowance_seconds;
  const over = live.breakUsed > allowance;
  const resume = () => endBreak.mutate(undefined, {
    onSuccess: () => toast({ title: 'Welcome back', body: 'Break ended — the clock is running again.', tone: 'success' }),
    onError: (e) => toast({ title: e.message, tone: 'danger' }),
  });

  if (midnight) {
    return (
      <>
        <MidnightShiftPill state={state} worked={live.worked} breakUsed={live.breakUsed} busy={startBreak.isPending}
          onBreak={() => startBreak.mutate(undefined, { onError: (e) => toast({ title: e.message, tone: 'danger' }) })}
          onOpenBreak={() => setHidden(false)} />
        <MidnightBreak open={state.on_break && !hidden} allowance={allowance} breakUsed={live.breakUsed} busy={endBreak.isPending}
          onResume={resume} onHide={() => setHidden(true)} onGames={() => { setHidden(true); navigate('/games'); }} />
      </>
    );
  }

  if (state.on_break) {
    return (
      <motion.div layout className="glass flex h-12 items-center gap-2 rounded-[18px] pl-4 pr-1.5" style={{ boxShadow: '0 0 0 1.5px rgba(255,159,10,.5)' }}>
        <Coffee className="size-4 text-warn" />
        <div className="text-left">
          <div className="text-[10px] font-bold uppercase tracking-wider text-warn [.midnight_&]:normal-case [.midnight_&]:tracking-normal">On break</div>
          <div className={clsx('tabular text-[14px] font-extrabold leading-tight', over && 'text-bad')}>
            {clock(live.onBreak)} <span className="text-3 text-[12px] font-semibold">· {duration(Math.max(0, allowance - live.breakUsed))} left</span>
          </div>
        </div>
        <Button size="sm" variant="primary" className="ml-1 h-9" icon={<Play className="size-3.5" />} loading={endBreak.isPending}
          onClick={() => endBreak.mutate(undefined, { onSuccess: () => toast({ title: 'Welcome back', body: 'Break ended — the clock is running again.', tone: 'success' }) })}>
          Resume
        </Button>
      </motion.div>
    );
  }

  return (
    <motion.div layout className="glass flex h-12 items-center gap-2 rounded-[18px] pl-4 pr-1.5">
      <span className="relative flex size-2.5">
        <span className="absolute inline-flex size-full animate-ping rounded-full bg-ok opacity-60" />
        <span className="relative inline-flex size-2.5 rounded-full bg-ok" />
      </span>
      <div className="text-left">
        <div className="text-3 text-[10px] font-bold uppercase tracking-wider [.midnight_&]:normal-case [.midnight_&]:tracking-normal">On shift</div>
        <div className="tabular text-[14px] font-extrabold leading-tight">{clock(live.worked)}</div>
      </div>
      <IconButton
        label={`Take a break (${duration(Math.max(0, allowance - live.breakUsed))} left today)`}
        className="ml-1"
        onClick={() => startBreak.mutate(undefined, { onError: (e) => toast({ title: e.message, tone: 'danger' }) })}
      >
        <Coffee className="size-[18px]" />
      </IconButton>
    </motion.div>
  );
}

/* ======================================================= the shift reminder */
/**
 * Someone wrote back and needs a person: a red bar on every page for the salesperson who should answer, and on the
 * home pages for admins. Gone as soon as it's answered or handed on.
 */
function ReplyBanner({ n, admin }: { n: number; admin: boolean }) {
  const { pathname } = useLocation();
  if (!n || pathname.startsWith('/samples/repl') || (admin && !['/admin', '/admin/overview', '/today', '/samples'].includes(pathname))) return null;
  return (
    <div className="mx-auto w-full max-w-[1440px] px-4 sm:px-6 lg:px-8">
      <Link to="/samples/replies" className="m-press mb-3 flex items-center gap-3 rounded-[20px] bg-[#d92d20] px-4 py-3 text-white">
        <span className="m-display tabular text-[26px] leading-none">{n}</span>
        <span className="min-w-0 flex-1 text-[14px] font-extrabold leading-tight">{admin ? (n === 1 ? 'person wrote back and is waiting for an answer' : 'people wrote back and are waiting for an answer') : (n === 1 ? 'person wrote back. Take over and answer them' : 'people wrote back. Take over and answer them')}</span>
        <span className="flex-none rounded-full bg-white px-3.5 py-1.5 text-[13px] font-extrabold text-[#d92d20]">Open</span>
      </Link>
    </div>
  );
}

function SignOutReminder() {
  const { tracksAttendance, signOut } = useAuth();
  const { state } = useAttendance();
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(t);
  }, []);
  if (!tracksAttendance || !state?.clocked_in || !state.scheduled_end) return null;
  const end = Date.parse(state.scheduled_end);
  if (now < end || state.arrival === 'off_schedule') return null;
  const autoAt = end + 60 * 60_000 + 5 * 60_000;
  const mins = Math.max(0, Math.round((autoAt - now) / 60_000));
  return (
    <div className="mx-auto max-w-[1440px] px-4 pt-3 sm:px-6 lg:px-8">
      <motion.div
        initial={{ opacity: 0, y: -8 }}
        animate={{ opacity: 1, y: 0 }}
        className="glass flex flex-wrap items-center gap-3 rounded-[22px] px-4 py-3"
        style={{ boxShadow: '0 0 0 1.5px rgba(255,159,10,.55)' }}
      >
        <AlertTriangle className="size-5 text-warn" />
        <div className="min-w-0 flex-1 text-[14px]">
          <b>Your shift ended at {time(state.scheduled_end)}.</b>{' '}
          <span className="text-2">Sign out now — otherwise you will be signed out automatically in about {mins} min and your admin will be told.</span>
        </div>
        <Button size="sm" variant="primary" icon={<LogOut className="size-4" />} onClick={() => void signOut()}>Sign out</Button>
      </motion.div>
    </div>
  );
}

/* =========================================================== the clock-in */
function ShiftGate() {
  const { tracksAttendance, profile, agent, signOut } = useAuth();
  const { state, fetchedAt, clockIn, startBreak } = useAttendance();
  const live = useLiveClock(state, fetchedAt);
  const toast = useToast();
  const { midnight } = useLook();
  const navigate = useNavigate();
  const settings = useSettings();
  // Midnight shows a "you're on" moment after clocking in, with a peek at the day's work.
  const [justOn, setJustOn] = useState(false);
  const makes = profile?.role === 'production' || profile?.role === 'admin';
  const day = useMyDay(midnight && makes && tracksAttendance && (!state?.clocked_in || justOn) ? profile?.id : undefined);
  // First-run onboarding waits while these screens (or a break) are up, or attendance is still loading.
  useReportShiftGate(tracksAttendance && (!state || !state.clocked_in || state.on_break || (midnight && justOn)));
  if (midnight && justOn && state?.clocked_in) {
    const today = localISO();
    const order = { changes: 0, late: 1, today: 2, tomorrow: 3, week: 4, later: 5, waiting: 6 } as const;
    const dot = { changes: '#ff453a', late: '#ff453a', today: '#7c5cff', tomorrow: '#ff9f0a', week: '#9a9aa3', later: '#9a9aa3', waiting: '#34d3a0' } as const;
    const sub = { changes: 'Changes asked', late: 'Late', today: 'Due today', tomorrow: 'Tomorrow', week: 'This week', later: 'Later', waiting: 'With client' } as const;
    const peek: Peek[] = (day.data?.tasks ?? []).map((t) => ({ t, g: groupOf(t, day.data!.latest.get(t.id), today) }))
      .filter((x) => x.g !== 'waiting').sort((a, b) => order[a.g] - order[b.g]).slice(0, 3)
      .map(({ t, g }) => ({ id: t.id, title: t.title, sub: sub[g], dot: dot[g], white: g === 'changes' || g === 'late' }));
    return (
      <MidnightOn signedIn={state.first_in} breakMinutes={Math.round(state.break_allowance_seconds / 60)} late={state.late_minutes} peek={peek}
        worked={live.worked} busy={startBreak.isPending}
        onBreak={() => startBreak.mutate(undefined, { onSuccess: () => setJustOn(false), onError: (e) => toast({ title: e.message, tone: 'danger' }) })}
        cta={makes ? 'Open my Today' : 'Let\u2019s go'} onGo={() => { setJustOn(false); if (makes) navigate('/today'); }} />
    );
  }
  if (!tracksAttendance || !state || state.clocked_in) return null;

  const start = state.scheduled_start ? Date.parse(state.scheduled_start) : null;
  const late = start ? Math.floor((Date.now() - start) / 60_000) : 0;
  const startShift = () => clockIn.mutate(undefined, {
    onSuccess: (s) => {
      // The phone look says it on the full "You're on" screen instead.
      if (midnight) { setJustOn(true); return; }
      toast({
        title: 'Shift started',
        body: s.arrival === 'on_time' || s.arrival === 'off_schedule' ? 'Have a great one.' : `Signed in ${s.late_minutes} min after your shift began.`,
        tone: s.arrival === 'on_time' || s.arrival === 'off_schedule' ? 'success' : 'warning',
      });
    },
    onError: (e) => toast({ title: e.message, tone: 'danger' }),
  });

  if (midnight) {
    return (
      <MidnightGate name={firstName(profile?.full_name)} greeting={greeting()} state={state} grace={settings.data?.grace_minutes ?? 15}
        waiting={day.data?.tasks.filter((t) => t.status !== 'review').length} busy={clockIn.isPending} onStart={startShift} onSignOut={() => void signOut()} />
    );
  }

  return (
    <div className="fixed inset-0 z-[70] grid place-items-center p-4">
      <motion.div className="absolute inset-0 bg-[var(--scrim)] backdrop-blur-xl" initial={{ opacity: 0 }} animate={{ opacity: 1 }} />
      <motion.div
        initial={{ opacity: 0, y: 30, scale: 0.96 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        transition={{ type: 'spring', stiffness: 260, damping: 26 }}
        className="glass-strong relative w-full max-w-[440px] rounded-[34px] p-8 text-center"
      >
        <div className="mx-auto w-fit"><Agent config={agent} size={150} mood="wave" /></div>
        <h2 className="mt-5 text-[26px] font-extrabold">{greeting()}, {firstName(profile?.full_name)}</h2>
        <p className="text-2 mt-1 text-[15px]">
          {state.first_in ? 'Welcome back — pick up where you left off.' : 'Ready when you are.'}
          {state.scheduled_start && <> Your shift starts at <b className="text-[color:var(--text)]">{time(state.scheduled_start)}</b>.</>}
        </p>
        {!state.first_in && late >= 15 && (
          <div className="mt-4 rounded-2xl bg-warn/15 px-4 py-3 text-[13px] font-semibold text-warn">
            You are {late} minutes late — this will be recorded.
          </div>
        )}
        <Button
          variant="primary"
          size="xl"
          block
          className="mt-6"
          icon={<Play className="size-5" />}
          loading={clockIn.isPending}
          onClick={startShift}
        >
          {state.first_in ? 'Resume my shift' : 'Start my shift'}
        </Button>
        <button type="button" onClick={() => void signOut()} className="text-3 mt-4 text-[13px] font-semibold hover:text-[color:var(--text)]">
          Not you? Sign out
        </button>
      </motion.div>
    </div>
  );
}

/* ============================================================ mobile tabs */
function TabBar({ groups }: { groups: ReturnType<typeof navFor> }) {
  const items = groups.flatMap((g) => g.items).filter((i) => i.mobile).slice(0, 4);
  const rest = groups.flatMap((g) => g.items).filter((i) => !items.includes(i));
  const [more, setMore] = useState(false);
  const navigate = useNavigate();
  const bar = useRef<HTMLElement>(null);
  useSnowLedge(bar, { radius: 26 });
  return (
    <>
      <nav ref={bar} className="glass fixed inset-x-3 z-30 flex items-center justify-around rounded-[26px] px-2 py-1.5 lg:hidden" style={{ bottom: 'max(12px, env(safe-area-inset-bottom))' }}>
        {items.map((item) => (
          <NavLink key={item.to} to={item.to} end={item.end} className="flex-1">
            {({ isActive }) => (
              <motion.div whileTap={{ scale: 0.9 }} className={clsx('relative flex flex-col items-center gap-0.5 rounded-2xl py-1.5', isActive ? 'text-[color:var(--text)]' : 'text-3')}>
                {isActive && <motion.span layoutId="tab-active" transition={spring} className="absolute inset-x-2 inset-y-0 rounded-2xl bg-[var(--fill-2)]" />}
                <span className="relative">
                  {item.icon}
                  {!!item.badge && <span className="absolute -right-2 -top-1.5"><NavBadge item={item} small /></span>}
                </span>
                <span className="relative text-[10px] font-bold">{item.short ?? item.label}</span>
              </motion.div>
            )}
          </NavLink>
        ))}
        {rest.length > 0 && (
          <button type="button" onClick={() => setMore(true)} className="text-3 flex flex-1 flex-col items-center gap-0.5 py-1.5">
            <MoreHorizontal className="size-[18px]" />
            <span className="text-[10px] font-bold">More</span>
          </button>
        )}
      </nav>
      <Sheet open={more} onClose={() => setMore(false)} title="More">
        <div className="grid gap-1">
          {rest.map((item) => (
            <button key={item.to} type="button" onClick={() => { navigate(item.to); setMore(false); }}
              className="flex items-center gap-3 rounded-2xl px-3 py-3 text-left font-semibold hover:bg-[var(--fill-2)]">
              {item.icon}<span className="flex-1">{item.label}</span><ChevronRight className="text-3 size-4" />
            </button>
          ))}
        </div>
      </Sheet>
    </>
  );
}

/* ========================================================= notifications */
