# Inbox AI agent: Shopify's Agent page and Practice scenarios training (1 Dec 2026)

The first Inbox pass left the AI agent as a section of Inbox settings. Shopify Inbox (Cairn &
Trail dev store) has its own flow: Inbox home's Agent card → **Edit** opens the Agent page,
**Training** opens Real conversations or Practice scenarios, and the To-do "Train your AI agent
on your brand voice" → Train agent opens Practice scenarios. Ours now follows it.

## Shopify's flow, and ours

1. Inbox home › Agent: Edit, Training ▾ (Real conversations, Practice scenarios), Assign agent
   to conversations. Ours: Edit → `/sales-channels/inbox/agent`; Training → conversations or
   `/sales-channels/inbox/agent/practice`; To-do "Train agent" → Practice scenarios.
2. Agent page (`components/inbox/agent/agent-page.tsx`): "‹ Inbox / Agent" with View
   conversations and ⋯; **Improve your agent with training** (Real conversations, Practice
   scenarios, the Trainer cards); **Persona** with the "Default ▾" picker (Default, Active) over
   the persona text (our brand voice, now up to 4000 characters); **Capabilities**: Product
   information ("Your products n" → active products), Store policies & FAQs ("Knowledge Base" →
   Inbox knowledge base), Learn from your team (switch), Order lookup, Human hand-off. Below them
   (ours) the store notes and question buttons. One save bar saves `ai`.
3. Practice scenarios (`practice-page.tsx`, `?category=support|store_policies|sales`):
   "‹ Agent / Practice scenarios"; the category menu (Support, Store policies, Sales); the card
   with "Simulated customer question", Response A and Response B, Back / Next and **Write
   response instead** (a box with "Submit your answer"); on the right **Training** (Sales, Store
   policies, Support counts, "—" for none) and "You've started shaping your agent's voice" with
   the Level 1 → Level 2 bar (a level per 10 picks).
4. Sidebar: Inbox › **Agent** first (Shopify shows only Agent; Conversations, Quick replies,
   Knowledge base and Settings stay). Settings › Agent row opens the Agent page; the old
   `?section=ai` page and `ai-agent-settings.tsx` are gone.

## Backend (additive, no migration)

- `@commerce/core/inbox` `training.ts`: categories, simulated questions (`{product}` becomes one
  of the store's active products), `InboxTrainingSchema` kept in the Inbox settings JSON as
  `training.examples` (60 newest), `trainingProgress`, `pickExamples`.
- `InboxSettingsPatchSchema` omits `training`, so no settings form can wipe the picks; the
  Inbox settings page now saves without `ai` too (the Agent page owns it).
- `ai-pack.ts` (moved out of `ai-agent.ts`): `inboxAiPack` builds what the agent reads (products,
  knowledge base, policies, past team answers, picked replies). The shopper chat and the
  practice scenarios share it, so a practice reply is the reply a shopper would get.
- `@commerce/ai` inbox agent: optional `examples` → "PREFERRED REPLIES" in the prompt, with a
  rule to copy their tone and wording; the brand voice guard is 4000 characters.
- API `inbox.training.progress` (read; also active product count), `inbox.training.scenario`
  (two replies via the assistant's AI allowance, nothing sent or saved), `inbox.training.choose`
  (keeps a pick, returns progress). Service `services/ai/inbox-training.ts`.
- Tests: `packages/core/src/inbox/training.test.ts`, a case in `ai-agent.test.ts` (a pick reaches
  the shopper chat's prompt and survives a settings save), `packages/api/test/inbox.test.ts`.

## Not like Shopify

- Real conversations opens our conversations list; Shopify filters "Agent conversations" and
  lets staff rate the agent's messages there. We have no per-message rating yet.
- One persona only: no "Create new persona", and no Sidekick "refine persona" button.
- Shopify's Customer personalization row is our "Learn from your team" switch (we do not
  personalise by shopping history); Order lookup covers only a signed-in shopper's own orders.
- Simulated questions are fixed templates per category with a store product, not AI-written.
- The Trainer picture and the level badge are drawn with tokens, not Shopify's artwork.
