import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import type { ProjectWithTeam } from '@/data/projects';
import { ChatThread } from '@/chat/Thread';
import type { Channel } from '@/chat/data';
import { Panel } from '@/ui/kit';
import { useLook } from '@/m/look';

/** The project page's chat: the same thread as the Chats tab, in a panel. ?chat=team opens the team chat. */
export function Messages({ project, isClient }: { project: ProjectWithTeam; isClient: boolean }) {
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const [jump, setJump] = useState<number | null>(null);
  const { midnight } = useLook();
  const [box, fit] = useFillToTabBar(midnight);
  const channel: Channel = !isClient && params.get('chat') === 'team' ? 'team' : 'client';
  const onChannel = useCallback((c: Channel, at?: number) => {
    setJump(at ?? null);
    setParams((p) => { if (c === 'team') p.set('chat', 'team'); else p.delete('chat'); return p; }, { replace: true });
  }, [setParams]);
  const thread = <ChatThread kind="p" id={project.id} channel={channel} embedded jumpTo={jump} onChannel={isClient ? undefined : onChannel} />;
  // A client in the phone look gets the "Talk to the team" screen (board C6): full width, no panel, back to Overview.
  // It is still the client channel only: ChatThread pins clients to it whatever `channel` says.
  if (midnight && isClient) {
    return (
      <div ref={box} className="-mx-4 overflow-hidden sm:mx-auto sm:max-w-[760px]" style={fit ?? { height: 'calc(100dvh - 120px)' }}>
        <ChatThread kind="p" id={project.id} channel="client" embedded jumpTo={jump} variant="client" onBack={() => navigate(`/projects/${project.id}`)} />
      </div>
    );
  }
  // The phone look: the chat fills the screen down to the floating tab bar, edge to edge on a phone, like the Chats tab.
  if (midnight) {
    return (
      <div ref={box} className="-mx-4 overflow-hidden sm:mx-0 sm:rounded-[30px]" style={fit ?? { height: 'calc(100dvh - 220px)' }}>
        {thread}
      </div>
    );
  }
  return (
    <Panel strong padded={false} className="h-[calc(100dvh-300px)] min-h-[520px] overflow-hidden">
      {thread}
    </Panel>
  );
}

/**
 * The height from this box's top to just above the Midnight tab bar, on any screen. The page's bottom
 * padding (which is there to clear the tab bar) is cancelled with a negative margin, so the window itself
 * never scrolls: only the thread does.
 */
function useFillToTabBar(on: boolean) {
  const ref = useRef<HTMLDivElement>(null);
  const [fit, setFit] = useState<{ height: number; marginBottom: number } | null>(null);
  useLayoutEffect(() => {
    if (!on) { setFit(null); return; }
    const measure = () => {
      const el = ref.current;
      if (!el) return;
      const top = el.getBoundingClientRect().top + window.scrollY;
      const nav = document.querySelector('nav[aria-label="Main"]');
      const limit = nav ? nav.getBoundingClientRect().top - 10 : window.innerHeight - 16;
      const main = el.closest('main');
      const pad = main ? parseFloat(getComputedStyle(main).paddingBottom) || 0 : 0;
      setFit({ height: Math.max(240, Math.round(limit - top)), marginBottom: -Math.max(0, Math.round(pad - (window.innerHeight - limit))) });
    };
    measure();
    // Again once the page's slide-in has settled, and whenever the screen changes size.
    const t = window.setTimeout(measure, 450);
    window.addEventListener('resize', measure);
    return () => { window.clearTimeout(t); window.removeEventListener('resize', measure); };
  }, [on]);
  return [ref, fit] as const;
}
