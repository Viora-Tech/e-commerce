/**
 * Shopify Inbox's Agent › Practice scenarios: a simulated shopper question and two replies the
 * Inbox AI agent would send, from the same data the shopper chat reads (`inboxAiPack`). Nothing
 * reaches a shopper: the merchant picks one (or writes their own) and `inbox.training.choose`
 * keeps it, so later answers copy its tone and wording. Runs under the assistant's switch and
 * monthly allowance (Settings → AI), like the other Inbox AI help.
 */
import {
  clampInboxAgent,
  generateStructured,
  InboxAgentSchema,
  inboxAgentContent,
  inboxAgentInstructions,
} from '@commerce/ai'
import {
  type InboxTrainingCategory,
  inboxAiPack,
  inboxState,
  trainingProductTitle,
  trainingQuestion,
} from '@commerce/core/inbox/server'
import { withStore } from '@commerce/db'
import { ORPCError } from '@orpc/server'
import { type AiCallContext, finishAiCall, startAiCall } from './guard'

/** Response B is asked to differ, so the merchant has a real choice to make. */
const VARIANT_B =
  'Write a second version of the reply in the same language as the shopper: keep the same facts, but change the wording, the length and the order, so the store can compare two styles.'

export type PracticeScenario = {
  category: InboxTrainingCategory
  index: number
  question: string
  responses: [string, string]
}

/** The practice question at `index` of `category` and the agent's two replies to it. */
export async function practiceScenario(
  context: AiCallContext,
  input: { category: InboxTrainingCategory; index: number },
  signal?: AbortSignal,
): Promise<PracticeScenario> {
  const { storeId } = context.scope
  const loaded = await withStore(context.db, storeId, async (tx) => {
    const state = await inboxState(tx, storeId)
    if (!state.installed) return null
    const question = trainingQuestion(
      input.category,
      input.index,
      await trainingProductTitle(tx, input.index),
    )
    const pack = await inboxAiPack(tx, storeId, question, { settings: state.settings })
    return { state, question, pack }
  })
  if (!loaded)
    throw new ORPCError('PRECONDITION_FAILED', { message: 'Install the Inbox app first' })
  const { state, question, pack } = loaded
  const call = await startAiCall(context, 'assistant')
  const content = inboxAgentContent({
    knowledge: state.settings.ai.knowledge,
    voice: state.settings.ai.voice,
    ...pack,
    orders: null,
    thread: [{ from: 'shopper', text: question }],
  })
  const instructions = inboxAgentInstructions(state.storeName)
  const ask = (extra: string | null) =>
    generateStructured({
      runtime: call.runtime,
      model: call.model,
      schema: InboxAgentSchema,
      instructions: extra ? `${instructions}\n${extra}` : instructions,
      content,
      abortSignal: signal,
    })
  try {
    const [a, b] = await Promise.all([ask(null), ask(VARIANT_B)])
    await finishAiCall(context.db, call, {
      inputTokens: a.usage.inputTokens + b.usage.inputTokens,
      outputTokens: a.usage.outputTokens + b.usage.outputTokens,
    })
    const shown = pack.products.map((p) => p.id)
    const reply = (out: typeof a.output) => clampInboxAgent(out, shown).reply
    return {
      category: input.category,
      index: input.index,
      question,
      responses: [reply(a.output), reply(b.output)],
    }
  } catch {
    throw new ORPCError('BAD_GATEWAY', {
      message: 'The AI could not finish this time. Please try again.',
      data: { reason: 'model_failed' },
    })
  }
}
