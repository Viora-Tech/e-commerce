import {
  type ChannelPreview,
  type ChannelTemplate,
  type ChannelTemplateSpec,
  type ChannelTemplateStatus,
  type MarketingSend,
  type Message,
  type NotificationChannel,
  type NotificationChannelFactory,
  renderWhatsapp,
  type SendResult,
  type TemplateData,
  type TemplateId,
} from '@commerce/notifications'
import { CODE_TEMPLATES } from './code-templates'
import { whatsappPreview } from './template-preview'
import { whatsappTemplateSpecs } from './template-specs'
import { fetchTemplateStatuses, postTemplate } from './templates-api'

export type WhatsappConfig = {
  phoneNumberId: string
  accessToken: string
  /** Language code of the approved templates, e.g. en or en_US. */
  templateLanguage: string
  /**
   * Send plain text instead of approved templates. Only works inside the 24h
   * customer-service window or with test numbers; for development.
   */
  useTextMessages: boolean
  /** WhatsApp Business Account id; needed to list approved templates for campaigns. */
  businessAccountId?: string | undefined
}

export type FetchLike = (input: string, init: RequestInit) => Promise<Response>

/** Same Graph version as Sales channels (META_GRAPH_VERSION in @commerce/core); v22.0 stops 20 May 2027. */
export const GRAPH_API = 'https://graph.facebook.com/v26.0'

const LOOPBACK = /^[a-z][a-z0-9+.-]*:\/\/(127\.0\.0\.1|localhost|\[::1\])(:\d+)?([/?#]|$)/i

/**
 * The Graph address calls go to, read at call time: `GRAPH_API`, or `META_GRAPH_BASE_URL` +
 * `/v26.0` when that is set (the api-rs parity sweep's local Meta fake). Same rule as
 * `testBaseUrl` in @commerce/payments: with NODE_ENV=production only a loopback address is taken,
 * so a stray variable on the live server can never send a store's token to another host.
 */
export function graphApi(): string {
  const base = process.env.META_GRAPH_BASE_URL
  if (!base) return GRAPH_API
  if (process.env.NODE_ENV === 'production' && !LOOPBACK.test(base)) return GRAPH_API
  return `${base.replace(/\/+$/, '')}/v26.0`
}

/**
 * Body parameters for each approved template, in the order the template's
 * {{1}} {{2}} ... placeholders expect. Merchants create templates named after
 * the TemplateId in Meta Business Manager with matching placeholders.
 */
export function templateParams(template: TemplateId, d: TemplateData): string[] {
  // A checkout kept as a draft is quoted by its draft number (#D57), never its placeholder.
  const n = d.draftNumber ? `D${d.draftNumber}` : String(d.orderNumber)
  switch (template) {
    case 'order_placed':
      return [d.customerName, d.storeName, n, d.totalLabel]
    case 'payment_received':
      return [d.totalLabel, d.storeName, n]
    case 'order_shipped':
      return [d.storeName, n, d.trackingUrl ?? '-']
    case 'order_edited':
    case 'payment_pending':
    case 'cod_pay_online':
      return [d.customerName, d.storeName, n, d.totalLabel, d.orderUrl ?? '-']
    case 'shipping_update':
      return [d.storeName, n, d.waybill ?? '-', d.trackingUrl ?? '-']
    case 'order_link':
    case 'order_split':
      return [d.customerName, d.storeName, n, d.orderUrl ?? '-']
    case 'draft_invoice':
      return [
        d.customerName,
        d.draftNumber ? `D${d.draftNumber}` : n,
        d.totalLabel,
        d.actionUrl ?? '-',
      ]
    case 'checkout_recovery':
      return [d.customerName, d.storeName, d.totalLabel, d.actionUrl ?? '-']
    case 'document_copy':
      return [d.customerName, d.storeName, n, d.links?.[0]?.url ?? '-']
    case 'login_code':
    case 'account_deletion_code':
    case 'email_change_code':
      return [d.code ?? '-']
    case 'email_changed':
      return [d.storeName, d.emailChange?.newEmail ?? '-']
    case 'bug_report_update':
      return [
        d.storeName,
        d.bugReport?.title ?? '-',
        d.bugReport?.status === 'live' ? 'fixed and live' : 'fixed, live with the next update',
        d.actionUrl ?? '-',
      ]
    case 'login_link':
    case 'newsletter_confirm':
    case 'staff_invite':
    case 'purchase_order':
    case 'plan_bill':
      return [d.storeName, d.actionUrl ?? '-']
    case 'year_recap':
      return [d.customerName, d.storeName, d.recap?.url ?? '-', d.recap?.endsLabel ?? '-']
    case 'welcome_coupon':
      return [d.customerName, d.storeName, d.welcome?.code ?? '-']
    case 'gift_card_issued':
      return [d.customerName, d.storeName, d.giftCard?.balanceLabel ?? '-', d.giftCard?.code ?? '-']
    case 'balance_request':
    case 'balance_reminder':
      return [d.customerName, d.storeName, n, d.balance?.dueLabel ?? '-', d.actionUrl ?? '-']
    case 'balance_received':
      return [d.storeName, n, d.totalLabel]
    case 'payment_reminder':
    case 'transfer_requested':
      return [d.customerName, d.storeName, n, d.totalLabel, d.orderUrl ?? '-']
    case 'unpaid_cancelled':
      return [d.customerName, d.storeName, n, d.totalLabel]
    // One template for the three affiliate messages: {{1}} store, {{2}} what happened, {{3}} amount
    // or code, {{4}} the dashboard link.
    case 'affiliate_update':
      return [
        d.storeName,
        d.affiliate?.kind === 'approved'
          ? 'You are approved'
          : d.affiliate?.kind === 'payout'
            ? 'Your payout was sent'
            : d.affiliate?.kind === 'rejected'
              ? 'Your application was not approved'
              : 'New sale through your link',
        d.affiliate?.amountLabel ?? d.affiliate?.couponCode ?? '-',
        d.affiliate?.portalUrl ?? '-',
      ]
    case 'contact_message':
      return [d.storeName, d.contactMessage?.name || '-']
    case 'customer_message':
      return [d.storeName, d.custom?.message || '-']
    case 'affiliate_application':
      return [d.storeName, d.affiliate?.name || '-']
    case 'review_request':
    case 'review_reminder':
      return [d.customerName, d.storeName, d.review?.items?.[0]?.url ?? '-']
    case 'review_reply':
      return [d.storeName, d.review?.productTitle ?? '-', d.review?.productUrl ?? '-']
    case 'review_reward':
      return [d.storeName, d.review?.rewardLabel ?? '-', d.review?.rewardCode ?? '-']
    // Email only in the catalogue; listed so the switch stays complete.
    case 'points_expiring':
      return [d.storeName, String(d.points?.expiringPoints ?? 0), d.points?.lastDay ?? '-']
    case 'question_answered':
      return [d.storeName, d.review?.productTitle ?? '-', d.review?.productUrl ?? '-']
    case 'question_asked':
      return [d.storeName, d.review?.productTitle ?? '-', d.actionUrl ?? '-']
    case 'unpaid_cancel_notice':
      return [d.storeName, n, d.totalLabel, d.deadlineLabel ?? '-']
    case 'staff_new_order':
      return [d.storeName, n, d.totalLabel, d.actionUrl ?? '-']
    case 'staff_daily_summary':
      return [
        d.storeName,
        d.dailySummary?.periodLabel ?? '-',
        String(d.dailySummary?.orders ?? 0),
        d.dailySummary?.salesLabel ?? '-',
        String(d.dailySummary?.toShip ?? 0),
      ]
    // Email only in the catalogue; listed so the switch stays complete.
    case 'staff_weekly_report':
    case 'staff_monthly_report':
      return [d.storeName, d.report?.netLabel ?? '-', d.actionUrl ?? '-']
    case 'staff_seo_weekly':
      return [d.storeName, d.seoWeekly?.periodLabel ?? '-', d.actionUrl ?? '-']
    // Inbox chat emails: email only in the catalogue; listed so the switch stays complete.
    case 'chat_reply':
    case 'chat_transcript':
    case 'staff_chat_waiting':
      return [d.storeName, d.actionUrl ?? '-']
    case 'back_in_stock_confirm':
      return [d.backInStock?.productTitle ?? '-', d.backInStock?.confirmUrl ?? '-']
    case 'back_in_stock_alert':
      return [d.backInStock?.productTitle ?? '-', d.storeName, d.backInStock?.productUrl ?? '-']
    case 'cod_confirm':
      return [d.customerName, d.storeName, n, d.totalLabel, d.actionUrl ?? '-']
    case 'return_requested':
    case 'return_received':
      return [d.storeName, d.returnInfo?.label ?? '-', n]
    case 'return_approved':
      return [d.storeName, d.returnInfo?.label ?? '-', n, d.returnInfo?.pickupWaybill ?? '-']
    case 'return_rejected':
      return [d.storeName, d.returnInfo?.label ?? '-', n, d.returnInfo?.decisionNote ?? '-']
    case 'return_refunded':
      return [d.storeName, d.returnInfo?.refundLabel ?? d.totalLabel, d.returnInfo?.label ?? '-']
    case 'return_exchanged':
      return [d.storeName, d.returnInfo?.label ?? '-', n, d.orderUrl ?? '-']
    // Email only in the catalogue; listed so the switch stays complete.
    case 'claim_message':
      return [d.storeName, d.returnInfo?.label ?? '-', d.actionUrl ?? '-']
    case 'out_for_delivery':
      return [d.storeName, n, d.trackingUrl ?? '-']
    case 'delivered':
      return [d.storeName, n]
    case 'delivery_failed':
      return [d.storeName, n, d.deliveryIssue?.reasonLabel ?? '-']
    case 'order_cancelled':
      return [d.customerName, d.storeName, n, d.totalLabel]
    case 'refund_issued':
      return [d.storeName, d.refund?.amountLabel ?? d.totalLabel, n, d.refund?.methodLabel ?? '-']
  }
}

/** WhatsApp placeholders may not contain newlines, tabs or 4+ spaces, nor be empty. */
const clean = (s: string): string => s.replace(/\s+/g, ' ').trim()
export const param = (s: string): string => clean(s) || '-'

/** One Graph call may take this long before the send counts as failed (and is retried). */
const GRAPH_TIMEOUT_MS = 15_000

/**
 * The `to` Meta needs: the full number with its country code, digits only. Checkout keeps an
 * Indian mobile as its 10 digits (`normaliseMobile`), so those get 91; a number from abroad is
 * stored with its + and country code and is left as it is.
 */
function whatsappTo(phone: string | undefined): string | null {
  const raw = phone?.trim() ?? ''
  const digits = raw.replace(/\D/g, '')
  if (!digits) return null
  if (raw.startsWith('+')) return digits
  if (/^0?[6-9]\d{9}$/.test(digits)) return `91${digits.slice(-10)}`
  return digits
}

export function buildPayload(config: WhatsappConfig, message: Message, to: string) {
  if (config.useTextMessages) {
    return {
      messaging_product: 'whatsapp',
      to,
      type: 'text',
      text: { body: renderWhatsapp(message.template, message.data).text },
    }
  }
  const parameters = templateParams(message.template, message.data).map((text) => ({
    type: 'text',
    text: param(text),
  }))
  const components: unknown[] = [{ type: 'body', parameters }]
  if (CODE_TEMPLATES.has(message.template)) {
    components.push({ type: 'button', sub_type: 'url', index: '0', parameters })
  }
  return {
    messaging_product: 'whatsapp',
    to,
    type: 'template',
    template: {
      name: message.template,
      language: { code: config.templateLanguage },
      components,
    },
  }
}

/** Payload for a marketing send: a named approved template with its body variables. */
export function buildTemplatePayload(
  config: WhatsappConfig,
  template: { name: string; language: string; variables: string[] },
  to: string,
) {
  if (config.useTextMessages) {
    return {
      messaging_product: 'whatsapp',
      to,
      type: 'text',
      text: { body: template.variables.map(clean).filter(Boolean).join(' ') || template.name },
    }
  }
  return {
    messaging_product: 'whatsapp',
    to,
    type: 'template',
    template: {
      name: template.name,
      language: { code: template.language || config.templateLanguage },
      components: template.variables.length
        ? [
            {
              type: 'body',
              parameters: template.variables.map((text) => ({
                type: 'text',
                text: param(text),
              })),
            },
          ]
        : [],
    },
  }
}

/**
 * A free-form text message: only allowed inside the 24-hour customer service window (the
 * customer wrote in the last 24 hours). Inbox replies. `preview_url` lets a pasted link show
 * its preview, as on the phone.
 */
export function buildTextPayload(to: string, body: string) {
  return {
    messaging_product: 'whatsapp',
    recipient_type: 'individual',
    to,
    type: 'text',
    text: { preview_url: true, body },
  }
}

/** What a free-form send answers: Meta's message id, or why it failed and whether a retry may help. */
export type WhatsappTextResult =
  | { ok: true; providerRef: string }
  | {
      ok: false
      error: string
      /** Meta's error code (`error.code`), e.g. 131047 for a closed 24-hour window. */
      code: number | null
      /** HTTP status; null when Meta was never reached (network, timeout). */
      status: number | null
      retryable: boolean
    }

/**
 * Graph error codes that mean "busy or broken for now", not "this message is wrong": unknown
 * and service errors (1, 2, 131000, 131016, 133004), rate limits (4, 80007, 130429) and the
 * per-customer pair limit (131056). Meta's error-codes reference, 11 Dec 2026.
 */
const RETRYABLE_CODES: ReadonlySet<number> = new Set([
  1, 2, 4, 80007, 130429, 131000, 131016, 131056, 133004,
])

/** Whether sending the same message again later may work: rate limits, 5xx, no answer. */
export function graphRetryable(status: number | null, code: number | null): boolean {
  if (code !== null && RETRYABLE_CODES.has(code)) return true
  if (status === null) return true
  return status === 429 || status >= 500
}

export type GraphTemplate = {
  name?: string
  language?: string
  status?: string
  category?: string
  rejected_reason?: string
  components?: { type?: string; text?: string }[]
}

/** Approved templates only: pending or rejected ones cannot be sent. */
export function approvedTemplates(data: GraphTemplate[]): ChannelTemplate[] {
  return data
    .filter((t) => t.status === 'APPROVED' && t.name && t.language)
    .map((t) => {
      const body = t.components?.find((c) => c.type === 'BODY')?.text ?? ''
      const placeholders = new Set(body.match(/\{\{\d+\}\}/g) ?? [])
      return {
        name: t.name as string,
        language: t.language as string,
        category: t.category ?? '',
        status: 'APPROVED',
        body,
        variableCount: placeholders.size,
      }
    })
}

/** Meta WhatsApp Cloud API. One HTTP call per message; nothing else. */
export class WhatsappChannel implements NotificationChannel {
  readonly id = 'whatsapp'
  readonly label = 'WhatsApp (Meta Cloud API)'
  readonly requires = 'phone' as const
  readonly medium = 'whatsapp' as const
  private readonly fetchImpl: FetchLike
  private readonly timeoutMs: number

  constructor(
    private readonly config: WhatsappConfig,
    fetchImpl?: FetchLike,
    options: { timeoutMs?: number | undefined } = {},
  ) {
    this.fetchImpl = fetchImpl ?? ((input, init) => fetch(input, init))
    this.timeoutMs = options.timeoutMs ?? GRAPH_TIMEOUT_MS
  }

  async send(message: Message): Promise<SendResult> {
    const to = whatsappTo(message.to.phone)
    if (!to) return { ok: false, error: 'recipient has no phone' }
    return this.post(buildPayload(this.config, message, to))
  }

  /** Broadcasts and automation steps: an approved template by name. */
  async sendMarketing(message: MarketingSend): Promise<SendResult> {
    if (message.kind !== 'whatsapp_template') {
      return { ok: false, error: 'WhatsApp sends approved templates only' }
    }
    const to = whatsappTo(message.to.phone)
    if (!to) return { ok: false, error: 'recipient has no phone' }
    return this.post(buildTemplatePayload(this.config, message.template, to))
  }

  /** Approved templates on the business account, for the campaign picker. */
  async listTemplates(): Promise<ChannelTemplate[]> {
    if (!this.config.businessAccountId) return []
    const url = `${graphApi()}/${this.config.businessAccountId}/message_templates?limit=200&fields=name,language,status,category,components`
    const res = await this.fetchImpl(url, {
      method: 'GET',
      headers: { authorization: `Bearer ${this.config.accessToken}` },
      signal: AbortSignal.timeout(this.timeoutMs),
    })
    const json = (await res.json().catch(() => ({}))) as {
      data?: GraphTemplate[]
      error?: { message?: string }
    }
    if (!res.ok) throw new Error(json.error?.message ?? `HTTP ${res.status}`)
    return approvedTemplates(json.data ?? [])
  }

  /** Every template on the business account with its review status (all pages). */
  templateStatuses(): Promise<ChannelTemplateStatus[]> {
    return fetchTemplateStatuses(this.fetchImpl, this.config, this.timeoutMs)
  }

  /** The message as the customer gets it: the approved template filled in (or test mode's text). */
  preview(message: Message): ChannelPreview {
    return whatsappPreview(message, this.config.useTextMessages)
  }

  /** Submits one message's template to Meta for review. Codes (Authentication) go by hand. */
  submitTemplate(spec: ChannelTemplateSpec): Promise<{ status: string }> {
    return postTemplate(this.fetchImpl, this.config, spec, this.timeoutMs)
  }

  /**
   * Inbox replies: one free-form text to a customer's WhatsApp id (digits with the country
   * code). Meta refuses it outside the 24-hour window (131047). Never throws.
   */
  sendText(input: { to: string; body: string }): Promise<WhatsappTextResult> {
    const to = whatsappTo(`+${input.to.replace(/\D/g, '')}`)
    if (!to) {
      return Promise.resolve({
        ok: false,
        error: 'recipient has no phone',
        code: null,
        status: null,
        retryable: false,
      })
    }
    return this.postGraph(buildTextPayload(to, input.body))
  }

  /**
   * Inbox, after the 24-hour window closed: one approved template (by name and language, with
   * its body values) to a customer's WhatsApp id. Meta allows templates at any time. Never throws.
   */
  sendTemplate(input: {
    to: string
    template: { name: string; language: string; variables: string[] }
  }): Promise<WhatsappTextResult> {
    const to = whatsappTo(`+${input.to.replace(/\D/g, '')}`)
    if (!to) {
      return Promise.resolve({
        ok: false,
        error: 'recipient has no phone',
        code: null,
        status: null,
        retryable: false,
      })
    }
    return this.postGraph(buildTemplatePayload(this.config, input.template, to))
  }

  private async post(payload: unknown): Promise<SendResult> {
    const r = await this.postGraph(payload)
    return r.ok ? r : { ok: false, error: r.error }
  }

  private async postGraph(payload: unknown): Promise<WhatsappTextResult> {
    let res: Response
    try {
      res = await this.fetchImpl(`${graphApi()}/${this.config.phoneNumberId}/messages`, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${this.config.accessToken}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(this.timeoutMs),
      })
    } catch (err) {
      const error = err instanceof Error ? err.message : String(err)
      return { ok: false, error, code: null, status: null, retryable: true }
    }
    const json = (await res.json().catch(() => ({}))) as {
      messages?: { id: string }[]
      error?: { message?: string; code?: unknown }
    }
    if (!res.ok) {
      const code = typeof json.error?.code === 'number' ? json.error.code : null
      return {
        ok: false,
        error: json.error?.message ?? `HTTP ${res.status}`,
        code,
        status: res.status,
        retryable: graphRetryable(res.status, code),
      }
    }
    const id = json.messages?.[0]?.id
    return id
      ? { ok: true, providerRef: id }
      : {
          ok: false,
          error: 'no message id in response',
          code: null,
          status: res.status,
          retryable: false,
        }
  }
}

export const whatsappFactory: NotificationChannelFactory<WhatsappConfig> = {
  id: 'whatsapp',
  label: 'WhatsApp (Meta Cloud API)',
  fields: [
    {
      key: 'phoneNumberId',
      label: 'Phone number ID',
      required: true,
      help: 'From Meta for Developers > WhatsApp > API setup.',
    },
    { key: 'accessToken', label: 'Access token', secret: true, required: true },
    {
      key: 'templateLanguage',
      label: 'Template language',
      help: 'Language code of your approved templates. Defaults to en.',
    },
    {
      key: 'businessAccountId',
      label: 'WhatsApp Business Account ID',
      help: 'Needed for Marketing: lists your approved templates for broadcasts and automations.',
    },
    {
      key: 'useTextMessages',
      label: 'Send plain text instead of templates (test mode)',
      type: 'boolean',
      help: 'Only reaches numbers that messaged you in the last 24h or test numbers.',
    },
  ],
  validateConfig(raw) {
    const r = (raw ?? {}) as Record<string, string | undefined>
    const errors: string[] = []
    if (!r.phoneNumberId || !/^\d+$/.test(r.phoneNumberId)) {
      errors.push('phone number ID should be numeric')
    }
    if (!r.accessToken) errors.push('access token is required')
    if (errors.length > 0) return { ok: false, errors }
    return {
      ok: true,
      config: {
        phoneNumberId: r.phoneNumberId as string,
        accessToken: r.accessToken as string,
        templateLanguage: r.templateLanguage?.trim() || 'en',
        useTextMessages: r.useTextMessages === 'true',
        businessAccountId: r.businessAccountId?.trim() || undefined,
      },
    }
  },
  create: (config) => new WhatsappChannel(config),
  templateSpecs: whatsappTemplateSpecs,
}
