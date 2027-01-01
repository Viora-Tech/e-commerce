'use client'

import { HOME_METRICS, type HomeMetric } from '@commerce/core/home-metrics'
import { useEffect, useState } from 'react'

/** The dashboard's cards under the metric row, in Shopify's order. */
const DASH_CARDS = [
  'totalSales',
  'breakdown',
  'channels',
  'aov',
  'products',
  'sessions',
  'conversion',
  'funnel',
  'checkoutDropOff',
  'devices',
  'locations',
  'states',
  'referrers',
  'pages',
  'payments',
] as const

export type DashCardId = (typeof DASH_CARDS)[number]

/** Shopify's four top cards, with sessions where Shopify has "Orders fulfilled" (not tracked per day). */
const DEFAULT_METRICS: readonly HomeMetric[] = ['gross', 'returning', 'sessions', 'orders']

type DashLayout = { metrics: HomeMetric[]; hidden: DashCardId[] }

const KEY = 'koo_analytics_dashboard'
const DEFAULT: DashLayout = { metrics: [...DEFAULT_METRICS], hidden: [] }

function read(): DashLayout {
  try {
    const raw = window.localStorage.getItem(KEY)
    if (!raw) return DEFAULT
    const parsed = JSON.parse(raw) as Partial<DashLayout>
    const metrics = DEFAULT_METRICS.map((fallback, i) => {
      const m = parsed.metrics?.[i]
      return m && (HOME_METRICS as readonly string[]).includes(m) ? m : fallback
    })
    const hidden = (parsed.hidden ?? []).filter((c): c is DashCardId =>
      (DASH_CARDS as readonly string[]).includes(c),
    )
    return { metrics, hidden }
  } catch {
    return DEFAULT
  }
}

function write(layout: DashLayout) {
  try {
    window.localStorage.setItem(KEY, JSON.stringify(layout))
  } catch {
    /* Private window or blocked storage: the layout lasts until the page closes. */
  }
}

/**
 * Which metrics sit in the top cards and which cards this viewer hid (Shopify's Customize),
 * remembered in this browser. The page renders the defaults first, then the saved layout.
 */
export function useDashLayout() {
  const [layout, setLayout] = useState<DashLayout>(DEFAULT)

  useEffect(() => {
    setLayout(read())
  }, [])

  const update = (next: DashLayout) => {
    setLayout(next)
    write(next)
  }

  return {
    metrics: layout.metrics,
    hidden: layout.hidden,
    pickMetric: (slot: number, metric: HomeMetric) => {
      const metrics = [...layout.metrics]
      /* A metric lives in one card: picking one already shown swaps the two. */
      const already = metrics.indexOf(metric)
      if (already >= 0) metrics[already] = metrics[slot] ?? metric
      metrics[slot] = metric
      update({ ...layout, metrics })
    },
    hide: (card: DashCardId) => update({ ...layout, hidden: [...layout.hidden, card] }),
    show: (card: DashCardId) =>
      update({ ...layout, hidden: layout.hidden.filter((c) => c !== card) }),
    reset: () => update(DEFAULT),
  }
}
