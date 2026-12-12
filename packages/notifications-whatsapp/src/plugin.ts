import { definePlugin } from '@commerce/plugins'
import { whatsappFactory } from './whatsapp'

/** Listed in commerce.config.ts; a store then installs it from Admin → Apps. */
export const whatsappPlugin = definePlugin({
  id: 'whatsapp',
  name: 'WhatsApp',
  version: '0.1.0',
  kind: 'connection',
  category: 'messages',
  company: 'Meta',
  description: 'Order updates on WhatsApp through the Meta Cloud API.',
  listing: {
    tagline: 'Order updates on WhatsApp through the Meta Cloud API.',
    highlights: ['Order confirmed, shipped and delivered messages', 'Your own WhatsApp number'],
    guide: '/merchant-guide/apps/whatsapp',
    worksWith: ['Abandoned cart reminders', 'Back in stock alerts'],
    keywords: ['whatsapp', 'messages', 'meta'],
  },
  access: {
    resources: [
      { resource: 'customers', level: 'read', why: 'Phone number, to send order updates' },
      {
        resource: 'orders',
        level: 'read',
        why: 'Order number, status and tracking link in the message',
      },
    ],
    summary: 'sends messages',
    shares: [
      {
        when: 'Sent per message',
        what: 'The shopper’s phone number and the message’s order details',
      },
    ],
  },
  provides: { notifications: [whatsappFactory] },
  admin: {
    icon: 'MessageSquare',
    pages: [
      // Redesigned 12 Dec 2026 after CK: WhatsApp Marketing & Chat (Carthike, 5.0, Built for
      // Shopify): Home (setup checklist and figures), Automations, Templates (list and phone
      // preview), the message log, Chat widget and Settings (connection card and the account
      // fields). Settings → Notifications links to `connect`.
      { path: '', title: 'WhatsApp', navLabel: 'Home', icon: 'MessageSquare' },
      {
        path: 'automations',
        title: 'WhatsApp automations',
        navLabel: 'Automations',
        icon: 'Workflow',
      },
      { path: 'templates', title: 'WhatsApp templates', navLabel: 'Templates', icon: 'FileText' },
      { path: 'messages', title: 'WhatsApp messages', navLabel: 'Message log', icon: 'Inbox' },
      {
        path: 'chat-widget',
        title: 'WhatsApp chat widget',
        navLabel: 'Chat widget',
        icon: 'MessageSquare',
      },
      { path: 'settings', title: 'WhatsApp settings', navLabel: 'Settings', icon: 'Settings' },
      { path: 'connect', title: 'Connect WhatsApp', icon: 'Settings' },
    ],
  },
})
