/**
 * The Face ID switch in the menus (iPhone app only). On: one tap turns it off. Off: it asks for
 * the password once, checks it, and saves it behind Face ID. The password sheet lives in the
 * shell (FaceIdSetupHost), so closing the menu that opened it doesn't close it too.
 */
import { useEffect, useState, type ReactNode } from 'react';
import { ScanFace } from 'lucide-react';
import { useAuth } from '@/app/auth';
import { rememberWithFaceId, useFaceId } from '@/app/faceId';
import { supabase } from '@/lib/supabase';
import { Button, Input, Sheet, isMidnight } from '@/ui/kit';
import { useToast } from '@/ui/toast';
import { PaperSheet } from '@/m/sheet';

const openers = new Set<() => void>();
const openSetup = () => openers.forEach((f) => f());

export function FaceIdRow({ className, iconClass = 'size-5 text-[#6e6e76]', onDone }: { className: string; iconClass?: string; onDone?: () => void }) {
  const faceId = useFaceId();
  const toast = useToast();
  if (!faceId.available) return null;
  return (
    <button type="button" className={className}
      onClick={async () => {
        if (faceId.on) {
          await faceId.turnOff();
          toast({ title: `${faceId.label} is off`, body: 'Sign in with your password next time.', tone: 'info' });
        } else {
          openSetup();
        }
        onDone?.();
      }}>
      <ScanFace className={iconClass} />
      {faceId.on ? `Turn off ${faceId.label}` : `Sign in with ${faceId.label}`}
    </button>
  );
}

/** Mounted once in the shell: the "Turn on Face ID" password sheet. */
export function FaceIdSetupHost() {
  const faceId = useFaceId();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const on = () => setOpen(true);
    openers.add(on);
    return () => { openers.delete(on); };
  }, []);
  if (!faceId.available) return null;
  return (
    <TurnOn open={open} label={faceId.label} onClose={() => setOpen(false)}
      onOn={() => { setOpen(false); toast({ title: `${faceId.label} is on`, body: 'Opening NUUKE signs you straight in.', tone: 'success' }); }} />
  );
}

function TurnOn({ open, label, onClose, onOn }: { open: boolean; label: string; onClose: () => void; onOn: () => void }) {
  const { session } = useAuth();
  const email = session?.user.email ?? '';
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const close = () => { setPassword(''); setError(null); onClose(); };

  const save = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!password || busy) return;
    setBusy(true);
    setError(null);
    try {
      // Checks the password (it refreshes this session, nothing else changes).
      const { error: bad } = await supabase.auth.signInWithPassword({ email, password });
      if (bad) throw new Error(/invalid login credentials/i.test(bad.message) ? 'That password isn\'t right.' : bad.message);
      await rememberWithFaceId(email, password);
      setPassword('');
      onOn();
    } catch (err) {
      setError((err as Error).message || `Couldn't turn on ${label}.`);
    } finally {
      setBusy(false);
    }
  };

  const body: ReactNode = (
    <form id="faceid-on" onSubmit={save} className="pb-1 pt-1" noValidate>
      <p className="text-2 text-[15px] leading-[1.5] [.midnight_&]:text-[#6e6e76]">
        Type your password once. It stays on this iPhone, locked behind {label}, and opening NUUKE signs you straight in.
      </p>
      <Input label="Password" type="password" autoComplete="current-password" autoFocus required value={password}
        onChange={(e) => setPassword(e.target.value)} className="mt-4" error={error} />
    </form>
  );
  const action = (
    <Button type="submit" form="faceid-on" variant="primary" size="lg" block loading={busy} disabled={!password}>
      Turn on {label}
    </Button>
  );

  if (isMidnight()) {
    return (
      <PaperSheet open={open} onClose={close} label={`Turn on ${label}`} footer={action}>
        <h2 className="m-display mb-2 text-[28px]">Turn on {label}</h2>
        {body}
      </PaperSheet>
    );
  }
  return <Sheet open={open} onClose={close} title={`Turn on ${label}`} footer={action}>{body}</Sheet>;
}
