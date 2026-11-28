/**
 * Copy for printing a batch's labels as one file (Figma 909:9249, the bulk result's Print card;
 * also Shipments › Booked's "Print labels"): the paper picker and what was left out.
 */
import type { LabelSheetSkipReason } from '@commerce/core'
import type { LabelSheetFormat } from '@commerce/core/label-sheet-layout'

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

export const labelSheetContent = {
  paper: 'Label paper',
  formats: {
    thermal4x6: '4 × 6 in thermal · 1 per page',
    thermal100x150: '100 × 150 mm thermal · 1 per page',
    a4x4: 'A4 · 4 per page',
    original: 'Courier’s own size',
  } as Record<LabelSheetFormat, string>,
  making: 'Making the file…',
  failed: 'Could not make the label file. Try again.',
  noneReady: 'None of these labels is ready yet. The couriers have not sent them.',
  tooMany: (max: number) => `Print up to ${max} labels at a time. Select fewer and try again.`,
  /** Toast after printing when some were left out: "1 label left out: #2503 Delhivery: no label yet". */
  leftOut: (n: number, list: string) => `${plural(n, 'label', 'labels')} left out: ${list}`,
  /**
   * One left-out label: "#2503 Delhivery: no label yet"; without an order or courier, less. A
   * failed fetch passes the courier's own words as `reason` ("The courier refused it: ...").
   */
  skipLine: (order: number | null, courier: string | null, reason: string) =>
    [order === null ? null : `#${order}`, courier ? `${courier}: ${reason}` : reason]
      .filter(Boolean)
      .join(' '),
  reasons: {
    not_found: 'not found',
    cancelled: 'cancelled',
    no_label: 'no label yet',
    failed: 'did not hand it over, try again',
    unreadable: 'not a PDF',
  } as Record<LabelSheetSkipReason, string>,
}

/**
 * The page "Print label" opens when the courier cannot hand the label over
 * (`/api/shipments/<id>/label`): the courier's sentence from the server, under this title.
 */
export const labelPageContent = {
  title: 'Label not ready',
  /** Title when the courier refused, or there is none on file. */
  failedTitle: 'Could not get the label',
  /** When something went wrong on our side and there is no courier sentence. */
  unknown: 'Something went wrong getting this label. Try again in a minute.',
  close: 'Close this tab and try again from the order.',
}
