import { useCallback, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import type { ProjectWithTeam } from '@/data/projects';
import { ChatThread } from '@/chat/Thread';
import type { Channel } from '@/chat/data';
import { Panel } from '@/ui/kit';

/** The project page's chat: the same thread as the Chats tab, in a panel. ?chat=team opens the team chat. */
export function Messages({ project, isClient }: { project: ProjectWithTeam; isClient: boolean }) {
  const [params, setParams] = useSearchParams();
  const [jump, setJump] = useState<number | null>(null);
  const channel: Channel = !isClient && params.get('chat') === 'team' ? 'team' : 'client';
  const onChannel = useCallback((c: Channel, at?: number) => {
    setJump(at ?? null);
    setParams((p) => { if (c === 'team') p.set('chat', 'team'); else p.delete('chat'); return p; }, { replace: true });
  }, [setParams]);
  return (
    <Panel strong padded={false} className="h-[calc(100dvh-300px)] min-h-[520px] overflow-hidden">
      <ChatThread kind="p" id={project.id} channel={channel} embedded jumpTo={jump} onChannel={isClient ? undefined : onChannel} />
    </Panel>
  );
}
