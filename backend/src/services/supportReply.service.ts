import { db } from '../lib/prisma'
import { sseEmit } from '../lib/sse'
import { notify } from '../lib/notify'

/** Write to a user as RupChain Support: lands in their Support chat, with a live update and a bell/push alert. */
export async function sendSupportMessage(userId: string, adminId: string, body: string): Promise<{ conversationId: string; messageId: string }> {
  const conversation = (await db.supportConversation.findFirst({ where: { userId }, orderBy: { createdAt: 'desc' } }))
    ?? (await db.supportConversation.create({ data: { userId } }))
  const message = await db.supportMessage.create({
    data: { conversationId: conversation.id, sender: 'admin', senderId: adminId, body },
  })
  await db.supportConversation.update({
    where: { id: conversation.id },
    data: { lastMessageAt: new Date(), unreadByUser: true, unreadByAdmin: false, status: 'open' },
  })
  sseEmit(userId, {
    type: 'support_message',
    payload: {
      scope: 'user',
      conversationId: conversation.id,
      message: { id: message.id, sender: 'admin', body: message.body, createdAt: message.createdAt },
    },
  })
  notify(userId, 'support', 'New message from Support', body.slice(0, 140), { conversationId: conversation.id })
  return { conversationId: conversation.id, messageId: message.id }
}
