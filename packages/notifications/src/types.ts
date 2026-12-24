import type { ChatEmail, ChatWaitingEmail } from './chat-types'
import type { PerformanceReport } from './report-types'
import type { SeoWeeklyEmail } from './seo-weekly-types'
import type { TemplateId } from './template-ids'
import type { ChannelTemplateSpec, ChannelTemplateStatus } from './template-types'

/**
 * The notification contract. Channels (email, WhatsApp, SMS) implement it; the
 * worker renders a template and hands the result to every channel a store has
 * enabled. Channels never touch the database or the order.
 */

export type { TemplateId } from './template-ids'

export type Recipient = {
  email?: string | undefined
  /** E.164 without the plus, e.g. 919876543210. */
  phone?: string | undefined
  name?: string | undefined
}

/** One parcel of an order that ships from several warehouses, for "Ships in 2 parcels". */
export type EmailParcel = {
  /** "New Delhi, Delhi" */
  from: string
  items: { title: string; quantity: number }[]
  /** "Tue, 18 Aug - Thu, 20 Aug"; null when no estimate was worked out. */
  dateRange: string | null
  /** Pre-order items that ship once they arrive. */
  onHold: boolean
}

/** The merchant's own subject and note for a hand-sent message ("Review email" dialog). */
export type CustomMessage = { subject?: string | undefined; message?: string | undefined }

/**
 * The store's own look for its emails: logo, brand colour, socials and how to reach it. Filled in
 * once per send by the store's channels (`storeNotificationChannels`), so no caller builds it.
 * Absent (platform emails, tests) means the neutral ink look.
 */
export type EmailBrandInfo = {
  logoUrl?: string | null | undefined
  /** The logo drawn on a dark background (an imported theme's `logo_dark`), when the store has one. */
  logoDarkUrl?: string | null | undefined
  /** Logo width in px as the theme sets it (60-320). */
  logoWidth?: number | undefined
  /** The theme's button colour and the text drawn on it, as `#rrggbb`. */
  colour?: string | undefined
  onColour?: string | undefined
  /** `https://<primary domain>`, for the menu row and footer links. */
  shopUrl?: string | null | undefined
  supportEmail?: string | null | undefined
  supportPhone?: string | null | undefined
  /** One line: "12 MG Road, Pune 411001". */
  address?: string | null | undefined
  social?: { platform: string; url: string }[] | undefined
}

/** Everything a template needs; built by the worker from the order row. */
export type TemplateData = {
  storeName: string
  /** The store's look (logo, colour, socials, support contact); see `EmailBrandInfo`. */
  brand?: EmailBrandInfo | undefined
  /** Set when the merchant edited the subject or added a note before sending. */
  custom?: CustomMessage | undefined
  /**
   * The store's saved design for this email (Settings → Notifications → Edit design), attached
   * at send time by the store's channels. Unknown until parsed: a broken one is ignored.
   */
  design?: unknown
  /** Absent for messages about a cart that is not an order yet. */
  orderNumber?: number | undefined
  /** Set while the order is still a draft (a draft invoice): shown as #D12 instead. */
  draftNumber?: number | undefined
  customerName: string
  totalLabel: string
  lines: {
    title: string
    quantity: number
    priceLabel: string
    imageUrl?: string | undefined
    /** A pre-order line's note as the shopper saw it at checkout (#936). */
    note?: string | undefined
  }[]
  /**
   * The shipping row above the total, labelled with the rate's name ("Bluedart") when the order
   * has one. Omitted when nothing was charged for shipping.
   */
  shipping?: { label: string; amount: string } | undefined
  /** GST split shown above the total, e.g. CGST/SGST or IGST rows. Omit to show only the total. */
  taxBreakdown?: { label: string; amount: string }[] | undefined
  /**
   * An order shipped from more than one warehouse: each parcel's origin, items and expected
   * dates ("Ships in 2 parcels"). Omitted for an order that ships in one.
   */
  parcels?: EmailParcel[] | undefined
  paymentMethodLabel: string
  /** The items before any discount, shown above shipping when it differs from the total. */
  subtotalLabel?: string | undefined
  /** The code or automatic discount taken off: "Discount (WELCOME10)", "− ₹780". */
  discount?: { label: string; amount: string } | undefined
  /** Paid already, to pay on delivery, or waiting for a UPI / bank transfer. */
  paymentState?: 'paid' | 'cod' | 'unpaid' | undefined
  /**
   * The order's route for the ticket at the top of order emails: the warehouse it leaves from and
   * the shopper's city, the courier service and when it should arrive. Omitted for an order with
   * no delivery (a gift card) or one that ships in several parcels (those list each parcel).
   */
  route?:
    | {
        from: string
        /** The warehouse's own name ("Waimers warehouse"). */
        fromNote?: string | undefined
        to: string
        /** Who receives it. */
        toNote?: string | undefined
        /** The shipping rate's name ("Delhivery Surface"), under the truck. */
        via?: string | undefined
        /** "Fri 21 – Sat 22 Nov". */
        etaLabel?: string | undefined
      }
    | undefined
  /** The delivery address, one line each: name, street, city and PIN. */
  shipTo?: string[] | undefined
  /** "19 November 2026". */
  placedLabel?: string | undefined
  /**
   * For an unpaid manual UPI / bank transfer order: how to pay, one line each (UPI ID, bank
   * details, reference, the shop's instructions). Shown on order_placed.
   */
  paymentInstructions?: string[] | undefined
  /** Printed in the footer under the store name, when the store has set one. */
  storeAddress?: string | undefined
  /** Set on order_shipped when the carrier gave us one. */
  trackingUrl?: string | undefined
  /** Courier tracking number, printed so the shopper can quote it. */
  waybill?: string | undefined
  /** For shipping_update: the tracking number the shopper had before, which no longer works. */
  previousWaybill?: string | undefined
  /** When the courier's delivered scan landed: "Fri 21 Nov, 2:14 pm". */
  deliveredLabel?: string | undefined
  /** The gateway's payment id or the transfer's reference, for payment_received. */
  paymentRef?: string | undefined
  /** For document_copy: the document's number, the seller GSTIN on it and the file's name. */
  document?:
    | { number?: string | undefined; gstin?: string | undefined; fileName?: string | undefined }
    | undefined
  /** For shipping_update: the courier that now carries the parcel, when known ("Blue Dart"). */
  courierLabel?: string | undefined
  /** A repeat of a hand-sent message the shopper already got (a draft invoice sent again). */
  reminder?: boolean | undefined
  /** Where the shopper can see the order (thank-you page). */
  orderUrl?: string | undefined
  /**
   * The store's "Return or claim" page (`/returns?order=N`), drawn on the delivered email. Set
   * only while the store takes returns online and shows the link (Settings → Returns).
   */
  returnsUrl?: string | undefined
  /** Pay link on a draft invoice, or the restore link on an abandoned cart. */
  actionUrl?: string | undefined
  /** For document_copy: what is attached, e.g. "tax invoice INV/25-26/0007". */
  documentLabel?: string | undefined
  /** Extra links installed apps add, e.g. "Download invoice" (`kind: 'invoice'`, drawn as a file). */
  links?: { label: string; url: string; kind?: 'invoice' | undefined }[] | undefined
  /** For delivery_failed: what the courier's latest scan said went wrong, if known. */
  deliveryIssue?: { reasonLabel?: string | undefined } | undefined
  /** For refund_issued: how much went back, by what method, and roughly when it lands. */
  refund?:
    | {
        amountLabel: string
        methodLabel: string
        /** e.g. "5 to 7 business days"; omitted when the method is immediate (gift card). */
        etaLabel?: string | undefined
      }
    | undefined
  /**
   * Store credit on this message. `appliedLabel` and `toPayLabel`: a draft invoice partly paid
   * with the customer's store credit ("Store credit −₹X", then "To pay ₹Y" under the total).
   * `change`: the balance moved on this message's event, as one line (credit used on the order,
   * or added by a refund or a return). Omitted when store credit had no part in it.
   */
  storeCredit?:
    | {
        /** "−₹500.00" */
        appliedLabel?: string | undefined
        toPayLabel?: string | undefined
        change?: { kind: 'used' | 'added'; amountLabel: string; balanceLabel: string } | undefined
      }
    | undefined
  /** For balance messages: what is still owed, what was paid up front, and when it must be paid by. */
  balance?:
    | {
        dueLabel: string
        depositLabel: string
        payByLabel?: string | undefined
        /** Shown when the store keeps the deposit if the balance is never paid. */
        depositNonRefundable?: boolean | undefined
        /**
         * `edit`: the store changed the order after it was paid and the new total is higher, so
         * the extra is due (no deposit, no pre-order wording). Absent: a deposit pre-order.
         */
        kind?: 'edit' | undefined
      }
    | undefined
  /** For unpaid_cancel_notice: when the order will be cancelled. */
  deadlineLabel?: string | undefined
  /** For login_code: the one-time code. */
  code?: string | undefined
  /** For back_in_stock_confirm/back_in_stock_alert: the product/variant and the links each carries. */
  backInStock?:
    | {
        productTitle: string
        variantTitle?: string | undefined
        /** Confirm-signup link (back_in_stock_confirm only). */
        confirmUrl?: string | undefined
        /** Where to buy it now (back_in_stock_alert). */
        productUrl?: string | undefined
        /** Stop future alerts for this signup; carried on every message. */
        unsubscribeUrl: string
      }
    | undefined
  /** For return_* messages: the return itself. `lines` then lists the items going back. */
  returnInfo?:
    | {
        /** e.g. "R-12". */
        label: string
        /** A `warranty` claim's new item is a replacement, not an exchange. */
        kind?: string | undefined
        reasonLabel?: string | undefined
        /** The merchant's reason for declining (return_rejected). */
        decisionNote?: string | undefined
        /** How the parcel comes back (return_approved): the courier collects, or the shopper sends it. */
        pickup?: 'courier' | 'customer' | undefined
        /** Return tracking number when a courier collects. */
        pickupWaybill?: string | undefined
        /** Amount and where it went (return_refunded). */
        refundLabel?: string | undefined
        refundMethod?: 'original' | 'store_credit' | undefined
        /** The order the items came back from (return_exchanged, which is about the new order). */
        originalOrderNumber?: number | undefined
      }
    | undefined
  /**
   * For review_request / review_reminder: the products to review, each with its own link, the
   * merchant's subject and the stop-these-emails link. For review_reply: the product and reply.
   * For review_reward: the product, the code, what it is worth and its last day.
   */
  review?:
    | {
        items?: { title: string; url: string; imageUrl?: string | undefined }[] | undefined
        /** The merchant's subject, product name already filled in. */
        subject?: string | undefined
        unsubscribeUrl?: string | undefined
        productTitle?: string | undefined
        productUrl?: string | undefined
        reply?: string | undefined
        /** For review_reply: the stars the shopper gave (1 to 5) and what they wrote. */
        rating?: number | undefined
        text?: string | undefined
        rewardCode?: string | undefined
        /** "10% off". */
        rewardLabel?: string | undefined
        /** "30 November 2026". */
        rewardUntil?: string | undefined
        /** For question_asked / question_answered: the shopper's question, as asked. */
        question?: string | undefined
        /** For question_answered: the store's answer. */
        answer?: string | undefined
        /** For question_asked: who asked, as the store shows it ("Asha K."), and their email. */
        askerName?: string | undefined
        askerEmail?: string | undefined
      }
    | undefined
  /**
   * For points_expiring (Loyalty points app): the points running out, their last day ("30
   * November 2026") and the points held now. One point is ₹1 off at checkout.
   */
  points?:
    | {
        expiringPoints: number
        lastDay: string
        balancePoints: number
      }
    | undefined
  /**
   * For affiliate_update: which news it is, already formatted. `kind` picks the wording:
   * approved (with the link and code), sale (a pending commission) or payout (money sent).
   */
  affiliate?:
    | {
        kind: 'approved' | 'sale' | 'payout' | 'rejected' | 'applied'
        name: string
        /** For rejected: the merchant's reason. */
        reason?: string | undefined
        /** For applied (to the merchant): how to reach them, where they post, what they wrote. */
        email?: string | undefined
        social?: string | undefined
        message?: string | undefined
        adminUrl?: string | undefined
        link?: string | undefined
        couponCode?: string | undefined
        amountLabel?: string | undefined
        /** For payout: the TDS taken and the merchant's reference. */
        tdsLabel?: string | undefined
        reference?: string | undefined
        portalUrl?: string | undefined
      }
    | undefined
  /** For contact_message: who wrote and what they said. */
  contactMessage?:
    | { name: string; email: string; phone: string; text: string; path: string }
    | undefined
  /** For the staff daily summary and weekly/monthly reports: the whole report, formatted. */
  report?: PerformanceReport | undefined
  /** For chat_reply and chat_transcript: the shopper's chat with the store. */
  chat?: ChatEmail | undefined
  /** For staff_chat_waiting: the chats nobody has answered yet. */
  chatWaiting?: ChatWaitingEmail | undefined
  /** For staff_seo_weekly: the week's Google moves and suggestions. */
  seoWeekly?: SeoWeeklyEmail | undefined
  /** For staff_daily_summary: the period and its figures, already formatted. */
  dailySummary?:
    | { periodLabel: string; orders: number; salesLabel: string; toShip: number }
    | undefined
  /** For email_changed: the new sign-in address, masked ("a•••@gmail.com"). */
  emailChange?: { newEmail: string } | undefined
  /** For bug_report_update: the report's title and where it got to. */
  bugReport?: { title: string; status: 'fixed' | 'live' } | undefined
  /** For staff_invite: who sent it, the role offered and the platform's own name (PLATFORM_EMAIL_NAME). */
  /** For plan_bill: what the bill is for, how much, and by when. */
  planBill?:
    | {
        /** `usage`: the month's per-order fees, billed on the 1st (`dueLabel`: pay by). */
        /** `autopay_failed`: Razorpay halted the UPI AutoPay mandate after its retries failed. */
        kind: 'new' | 'renewal' | 'overdue' | 'usage' | 'fair_use' | 'autopay_failed'
        /** "Growth plan (monthly)", "Reviews app", "Per-order fees for October 2026". */
        what: string
        amountLabel: string
        /** "25 Oct 2026": when the paid time ends or ended. */
        dueLabel: string
        platformName: string
      }
    | undefined
  staffInvite?:
    | {
        inviterEmail: string
        roleLabel?: string | undefined
        platformName: string
      }
    | undefined
  /** For purchase_order: which order, who it is for, when it should arrive and the merchant's note. */
  purchaseOrder?:
    | {
        /** "PO7". */
        numberLabel: string
        supplierName: string
        expectedLabel?: string | undefined
        /** The merchant's own words, printed under the items. */
        message?: string | undefined
      }
    | undefined
  /** For year_recap: the year, the customer's private recap link, when it stops, and whether a gift waits inside. */
  recap?: { year: number; url: string; endsLabel: string; hasGift: boolean } | undefined
  /** For welcome_coupon: the code, what it takes off ("10%") and its terms, one line. */
  welcome?: { code: string; valueLabel: string; terms?: string | undefined } | undefined
  /** A few products to show under the message ("Popular right now"): welcome and gift card emails. */
  products?:
    | { title: string; priceLabel: string; url: string; imageUrl?: string | undefined }[]
    | undefined
  /** For gift_card_issued: the code in full (the only place it is ever shown) and its terms. */
  giftCard?:
    | {
        code: string
        balanceLabel: string
        expiresLabel?: string | undefined
        message?: string | undefined
      }
    | undefined
}

/** A file sent with an email. Channels that cannot carry files ignore it. */
export type Attachment = {
  filename: string
  contentType: string
  content: Uint8Array
}

export type Message = {
  to: Recipient
  template: TemplateId
  data: TemplateData
  attachments?: Attachment[] | undefined
}

export type SendResult =
  | { ok: true; providerRef: string }
  | {
      ok: false
      error: string
      /**
       * The provider, not the message, failed (network, throttling, 5xx, account paused), so
       * another provider may well deliver it. Absent means "don't know": no fallback.
       */
      retryable?: boolean | undefined
    }

/**
 * A marketing send: an email the platform already rendered (campaigns,
 * automations), or an approved WhatsApp template by name. Unlike `Message`
 * the channel does no templating of its own.
 */
export type MarketingSend =
  | {
      kind: 'email'
      to: Recipient
      subject: string
      html: string
      text: string
      /** Extra headers, e.g. List-Unsubscribe and List-Unsubscribe-Post. */
      headers?: { name: string; value: string }[] | undefined
    }
  | {
      kind: 'whatsapp_template'
      to: Recipient
      template: { name: string; language: string; variables: string[] }
    }

/** An approved message template, as the provider reports it (WhatsApp). */
export type ChannelTemplate = {
  name: string
  language: string
  /** MARKETING, UTILITY or AUTHENTICATION on WhatsApp. */
  category: string
  status: string
  /** Body text with {{1}}-style placeholders, for the picker's preview. */
  body: string
  variableCount: number
}

export type NotificationChannel = {
  /** Stable id used in store settings and the notification table. Lowercase, no spaces. */
  readonly id: string
  readonly label: string
  /** Which recipient field this channel needs; the worker skips it when the order has none. */
  readonly requires: 'email' | 'phone'
  /**
   * Phone channels only: how the message travels. Absent means WhatsApp, the
   * only phone channel before SMS apps existed. Sign-in codes by SMS need a
   * channel that says `sms`.
   */
  readonly medium?: 'sms' | 'whatsapp'
  /** Never throws: transport errors come back as `{ ok: false }` so the worker can retry. */
  send(message: Message): Promise<SendResult>
  /** Marketing sends; channels without it cannot carry campaigns or automations. Never throws. */
  sendMarketing?(message: MarketingSend): Promise<SendResult>
  /** Approved templates the channel may send (WhatsApp). Throws on transport errors. */
  listTemplates?(): Promise<ChannelTemplate[]>
  /**
   * Every template on the account with its review status (approved, pending, rejected), for
   * Apps → WhatsApp → Templates. Throws on transport errors with the provider's own message.
   */
  templateStatuses?(): Promise<ChannelTemplateStatus[]>
  /** Sends one message's template to the provider for review. Throws with the provider's message. */
  submitTemplate?(spec: ChannelTemplateSpec): Promise<{ status: string }>
  /**
   * The message exactly as the customer receives it (WhatsApp: the approved template's body with
   * its variables filled), for the admin's "Review" dialog. `carriesNote`: whether the merchant's
   * own note (`data.custom.message`) reaches the customer at all. Never throws.
   */
  preview?(message: Message): ChannelPreview
}

/** What `NotificationChannel.preview` shows: the text as delivered and whether a note fits in it. */
export type ChannelPreview = { text: string; carriesNote: boolean }

/** Same shape as the payments ProviderField; copied so this package stays dependency-free. */
export type ProviderField = {
  key: string
  label: string
  /** Encrypted at rest and masked in the UI. */
  secret?: boolean
  required?: boolean
  multiline?: boolean
  /** `boolean` renders a checkbox and stores 'true' | 'false'. Defaults to text. */
  type?: 'text' | 'boolean'
  help?: string
}

export type NotificationChannelFactory<Config> = {
  id: string
  label: string
  /** What the merchant fills in Settings > Notifications. Drives the form. */
  fields: ProviderField[]
  validateConfig(raw: unknown): { ok: true; config: Config } | { ok: false; errors: string[] }
  create(config: Config): NotificationChannel
  /**
   * Template channels (WhatsApp): the template each message needs, written from the channel's
   * own copy, so the admin can show it and submit it. `storeName` fills the examples.
   */
  templateSpecs?(ids: readonly TemplateId[], storeName: string): ChannelTemplateSpec[]
}
