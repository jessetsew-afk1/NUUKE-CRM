import { MessagesSquare } from 'lucide-react';
import { ChatList } from './ChatList';
import './chat.css';

/**
 * The Chats tab. On a phone it is the list; on a wide screen the list sits beside an empty pane
 * (ThreadPage fills that pane with the open chat). The lead's shell sets --chat-offset to the
 * height of its own chrome if it differs from the default.
 */
export default function ChatsPage() {
  return (
    <div className="chat-root lg:grid lg:h-[calc(100dvh-var(--chat-offset,7rem))] lg:grid-cols-[380px_minmax(0,1fr)] lg:gap-4 lg:overflow-hidden lg:rounded-[30px]">
      <div className="lg:overflow-y-auto lg:rounded-[30px] lg:bg-[var(--c-raised)]">
        <ChatList />
      </div>
      <div className="hidden place-items-center rounded-[30px] bg-[var(--c-raised)] text-center lg:grid">
        <div>
          <MessagesSquare className="mx-auto mb-3 size-10 text-iris" />
          <div className="chat-title text-[22px] font-extrabold">Pick a chat</div>
          <p className="mt-1 text-[14px] text-[color:var(--c-muted)]">Client chats, team chats and DMs, all in one place.</p>
        </div>
      </div>
    </div>
  );
}
