/**
 * Chats for the app shell. The pages load on demand:
 *   const ChatsPage = lazy(loadChatsPage);    // /chats
 *   const ThreadPage = lazy(loadThreadPage);  // /chats/:kind/:id/:channel?
 * useChatBadge() is the tab bar's unread number (it only pulls in the small data layer).
 */
export const loadChatsPage = () => import('./ChatsPage');
export const loadThreadPage = () => import('./ThreadPage');
export { useChatBadge } from './data';
