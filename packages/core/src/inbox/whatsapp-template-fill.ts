/** SOURCE OF TRUTH: WhatsApp templates sent from Inbox, the pure rules — WHAT: the template a staff member picks once the 24-hour window has closed (`InboxTemplateSchema`), its `{{n}}` placeholders, the values Inbox suggests for them from the customer and their latest order (`suggestTemplateVariables`), and the filled-in text stored as the message body (`fillTemplateBody`) / WHY: the admin picker and the server must agree on placeholders and the preview, without the database in the browser */
import type { z } from 'zod'
import { previewWhatsappBody, WhatsappTemplateRefSchema } from '../marketing/whatsapp'

/** The approved template a staff member sends into a WhatsApp thread, with one value per `{{n}}`. */
export const InboxTemplateSchema = WhatsappTemplateRefSchema
export type InboxTemplate = z.infer<typeof InboxTemplateSchema>

/** What Inbox knows about the customer to fill a template with; empty strings when unknown. */
export type TemplateFacts = {
  firstName: string
  fullName: string
  /** The customer's latest order, as shoppers read it ("#1042"). */
  orderNumber: string
  storeName: string
}

export const EMPTY_TEMPLATE_FACTS: TemplateFacts = {
  firstName: '',
  fullName: '',
  orderNumber: '',
  storeName: '',
}

/** The distinct placeholder numbers in a body, in number order: "{{2}} {{1}} {{2}}" → [1, 2]. */
export function templatePlaceholders(body: string): number[] {
  const seen = new Set<number>()
  for (const m of body.matchAll(/\{\{(\d+)\}\}/g)) seen.add(Number(m[1]))
  return [...seen].sort((a, b) => a - b)
}

/** How many values a body needs: its highest placeholder number (Meta numbers them 1..n). */
export function templateVariableCount(body: string): number {
  return templatePlaceholders(body).at(-1) ?? 0
}

const ORDER_BEFORE = /(order|#|order\s*(no\.?|number|id))[\s:#-]*$/i
const NAME_BEFORE = /\b(hi|hello|hey|dear|namaste|thanks|thank you)[\s,]*$/i
const STORE_BEFORE = /\b(from|team|at|with|shopping)[\s,]*$/i

/**
 * Suggested values for a template's placeholders from the words just before each one: "order
 * {{2}}" gets the latest order number, "Hi {{1}}" the first name, "from {{3}}" the store name;
 * an otherwise unknown `{{1}}` gets the first name (Meta's own examples start that way). A fact
 * Inbox does not know stays empty, so staff type it.
 */
export function suggestTemplateVariables(body: string, facts: TemplateFacts): string[] {
  const count = templateVariableCount(body)
  return Array.from({ length: count }, (_, i) => {
    const n = i + 1
    const at = body.indexOf(`{{${n}}}`)
    if (at < 0) return ''
    const before = body.slice(Math.max(0, at - 24), at)
    // "Order #{{1}}" already has its "#".
    if (ORDER_BEFORE.test(before)) {
      return before.trimEnd().endsWith('#')
        ? facts.orderNumber.replace(/^#/, '')
        : facts.orderNumber
    }
    if (NAME_BEFORE.test(before)) return facts.firstName || facts.fullName
    if (STORE_BEFORE.test(before)) return facts.storeName
    return n === 1 ? facts.firstName || facts.fullName : ''
  })
}

/** Whether every placeholder has a value: Meta refuses a template send with an empty parameter. */
export function templateVariablesComplete(body: string, variables: readonly string[]): boolean {
  return templatePlaceholders(body).every((n) => Boolean(variables[n - 1]?.trim()))
}

/** The message as the customer reads it: the template body with the chosen values in place. */
export const fillTemplateBody = previewWhatsappBody
