/**
 * The client's menu in Midnight, opened from their project's round letter on Overview. The tab
 * bar holds the four places of the designs; everything else (calendar, team, invoices, account)
 * lives here, in the same white sheet as the rest of the app.
 */
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { LogOut, Repeat, Smartphone, UserX } from 'lucide-react';
import { useAuth } from '@/app/auth';
import { FaceIdRow } from '@/app/FaceIdRow';
import { isDue, useMyInvoices } from '@/data/invoices';
import { firstName } from '@/lib/format';
import { navFor } from '@/shell/nav';
import { EverythingList } from '@/m/TabBar';
import { PaperSheet } from '@/m/sheet';
import { useLook } from '@/m/look';

export function ClientMenu({ open, onClose, projectId, onSwitch }: { open: boolean; onClose: () => void; projectId: number; onSwitch?: () => void }) {
  const navigate = useNavigate();
  const { profile, signOut } = useAuth();
  const { setLook } = useLook();
  const [leaving, setLeaving] = useState(false);
  const invoices = (useMyInvoices().data ?? []).filter(isDue).length;
  const base = `/projects/${projectId}`;
  const tabs = new Set([base, `${base}/files`, `${base}/board`, `${base}/messages`]);
  const groups = navFor('client', { projectId, invoices })
    .map((g) => ({ ...g, items: g.items.filter((i) => !tabs.has(i.to)) }))
    .filter((g) => g.items.length);
  const row = 'm-press flex min-h-12 w-full items-center gap-3 rounded-2xl px-3 text-left text-[15px] font-bold hover:bg-[#f2f2f5]';

  return (
    <PaperSheet open={open} onClose={onClose} label="Your menu">
      <EverythingList title={`Hi ${firstName(profile?.full_name)}`} groups={groups} onGo={(to) => { navigate(to); onClose(); }} />
      <div className="mt-4 grid gap-0.5 border-t border-[#ececf0] pt-3 text-[#0b0b10]">
        {onSwitch && (
          <button type="button" className={row} onClick={() => { onClose(); onSwitch(); }}>
            <Repeat className="size-5 text-[#6e6e76]" />Switch project
          </button>
        )}
        <button type="button" className={row} onClick={() => { setLook('classic'); onClose(); }}>
          <Smartphone className="size-5 text-[#6e6e76]" />Use the classic look
        </button>
        <FaceIdRow className={row} onDone={onClose} />
        <button type="button" className={row} onClick={() => { window.location.href = 'mailto:billing@nuuke.us?subject=Please%20delete%20my%20NUUKE%20account'; }}>
          <UserX className="size-5 text-[#6e6e76]" />Delete my account
        </button>
        <button type="button" className={`${row} text-bad`} disabled={leaving} onClick={async () => { setLeaving(true); await signOut(); }}>
          <LogOut className="size-5" />{leaving ? 'Signing out…' : 'Sign out'}
        </button>
      </div>
    </PaperSheet>
  );
}
