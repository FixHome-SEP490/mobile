// src/screens/technician/technician-chat-shortcut.ts
import { messagingApi, type ConversationItem } from '../../api/messaging.api';

export interface ChatShortcutTarget {
  conversationId: string;
  counterpartName: string;
  serviceName?: string;
}

/**
 * Mirrors web's chatStore.openConversationForBooking: a client-side lookup in the
 * technician's own conversation list, never a create call. Returns null when no
 * conversation exists yet for that booking (nothing to open).
 */
export async function findChatForBooking(bookingId: string): Promise<ChatShortcutTarget | null> {
  const conversations = await messagingApi.listConversations();
  const match = conversations.find((c) => c.bookingId === bookingId);
  return match ? targetOf(match) : null;
}

function targetOf(match: ConversationItem): ChatShortcutTarget {
  return {
    conversationId: match.id,
    counterpartName: match.counterpart.fullName,
    serviceName: match.serviceName ?? undefined,
  };
}

/**
 * One chat button for several devices: the first device in `bookingIds` whose conversation still takes messages (the
 * server's `canSend`). Only when all of them are closed does it open a history, again in that order.
 */
export async function findChatForVisit(bookingIds: readonly string[]): Promise<ChatShortcutTarget | null> {
  const conversations = await messagingApi.listConversations();
  const first = (open: boolean) => bookingIds.flatMap((id) => conversations.filter((c) => c.bookingId === id && (!open || c.canSend)))[0];
  const match = first(true) ?? first(false);
  return match ? targetOf(match) : null;
}
