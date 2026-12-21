/** The shapes of ShipGlobal's vendor API answers (`/apiv1/...`), as far as the docs show them. */

/** Every answer carries `success`; a refusal adds `error` (and often `error_code`) or `msg`. */
export type Answer = {
  success?: boolean
  error?: string
  error_code?: string
  msg?: string
  message?: string
}

export type RatesResponse = Answer & {
  billed_weight?: number
  billed_weight_unit?: string
  currency?: string
  services?: {
    title?: string
    notes?: string
    transit_time?: string
    price?: { logistic_fee?: number }
    subtotal_fee?: number
  }[]
}

export type LabelResponse = Answer & { tracking?: string; label?: string }

export type TrackingResponse = Answer & {
  data?: {
    awbInfo?: { status?: string }
    awbEvents?: {
      awb_history_datetime?: string
      awb_history_location?: string
      awb_history_comment?: string
      awb_event_code?: string
    }[]
  }
}

export const reasonOf = (a: Answer) => (a.error || a.msg || a.message || '').trim()
