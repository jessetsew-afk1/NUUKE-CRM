import { useCallback } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { ChatList } from './ChatList';
import { chatPath, refKey, type Channel } from './data';
import { ChatThread } from './Thread';
import './chat.css';

/**
 * One chat, at /chats/:kind/:id/:channel? (kind 'p' with channel 'client' | 'team', or 'dm').
 * Full screen on a phone (over the tab bar, like any messenger); beside the list on a wide screen.
 * ?m=<message id> opens the chat at that message.
 */
export default function ThreadPage() {
  const { kind, id, channel } = useParams();
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const chatKind = kind === 'dm' ? 'dm' : kind === 'p' ? 'p' : null;
  const chatId = Number(id);
  const chan: Channel | null = chatKind === 'p' ? (channel === 'team' ? 'team' : 'client') : null;
  const jump = Number(params.get('m')) || null;

  const onChannel = useCallback((c: Channel, at?: number) => {
    navigate(`${chatPath({ kind: 'p', id: chatId, channel: c })}${at ? `?m=${at}` : ''}`, { replace: true });
  }, [navigate, chatId]);
  const onBack = useCallback(() => navigate('/chats'), [navigate]);

  if (!chatKind || !Number.isFinite(chatId) || chatId <= 0) {
    return <div className="chat-root grid min-h-[60vh] place-items-center text-center font-bold">This chat link isn't right.</div>;
  }
  const active = refKey({ kind: chatKind, id: chatId, channel: chan });
  return (
    <div className="chat-root fixed inset-0 z-[60] lg:static lg:z-auto lg:grid lg:h-[calc(100dvh-var(--chat-offset,7rem))] lg:grid-cols-[380px_minmax(0,1fr)] lg:gap-4 lg:bg-transparent">
      <div className="hidden overflow-y-auto rounded-[30px] bg-[var(--c-raised)] lg:block">
        <ChatList activeKey={active} compact />
      </div>
      <div className="h-full min-h-0 overflow-hidden lg:rounded-[30px] lg:border lg:border-[var(--hairline)]">
        <ChatThread key={`${chatKind}:${chatId}`} kind={chatKind} id={chatId} channel={chan} jumpTo={jump} onBack={onBack} onChannel={chatKind === 'p' ? onChannel : undefined} />
      </div>
    </div>
  );
}
