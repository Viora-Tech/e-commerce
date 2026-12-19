# Merchant app: Search, Customers, Inbox and Chat

**What changed** (apps/merchant, Figma V2 frames 1363:969, 1363:1133, 1363:1255, 1363:1395, 1365:1708)

- **Search tab**: one box over orders, customers, products and returns, with a tab and count per
  kind, a best match card and "See all". It searches as you type (300 ms pause); each answer is kept
  under its own words, so an older answer is never shown. The last 6 searches that found something
  stay in the phone's keychain for the open store; logging out clears them. The Orders header has its
  search button back.
- **Customers** (`/customers`, `/customer/[id]`): Top spenders, New, and COD risk when the COD & RTO
  app is installed. The customer page has the total spent, prepaid share, returns, store credit, Call /
  WhatsApp / Email through the phone's own apps, the address with copy, and the orders.
- **Inbox** (`/inbox`, `/chat/[id]`): chats with channel, preview and unread count; the chat with older
  pages, the latest order, saved replies, AI drafts and the reply box. The Store tab has an Inbox row
  with the unread count; it stays away when Inbox is not installed or the role may not read it.
- **API**: `inbox.list` rows carry `channel` and the input takes an optional `channel`; the risky
  orders of `codRto.orders` carry `customerId`. Permissions are unchanged (`inbox.read`,
  `orders.read`).

**Rules worth keeping**

- A reply goes out only from the Send button (`lib/outbox.ts`). Its `clientId` is made once and kept
  for Try again, and the server stores one message per `clientId`, so a customer cannot get it twice.
  No answer within 30 seconds counts as "no connection", not as "not sent".
- A reply WhatsApp itself refused can be put back in the box; sending it again is a new message.
- AI drafts spend the store's AI allowance: asked only on a tap, never retried, and they only fill
  the box.
- The box closes on the same rule as the admin (`whatsappReplyOpen`, 24 hours). Templates are sent
  from the admin.
- Polling (chat 4 s, list 15 s) runs only while the screen is in front and the app is open.

**Left out, because the server has no such data**: email chats, "online", "Top 1%", exchanges as their
own number, the change in repeat buyers against last month, product photos on the chat's order card.
A return opens its order, as the app has no return page yet.

**Copy address** uses React Native's own `Clipboard`, which is deprecated; move to `expo-clipboard`
when a package can be added.

**Release the admin first**: an older admin sends no `channel`, so the chips would be blank and the
WhatsApp / Store chat tabs would list every chat.

**Not checked**: the screens were not opened on a phone and no reply was sent. Checked with the type
checker, Biome, the component checker and unit tests of the pure rules. The new lines in
`inbox-staff.test.ts` were not run, as they need the test database.
