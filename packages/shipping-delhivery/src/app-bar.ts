import { type AppBarContext, type AppBarSummary, courierAppBar } from '@commerce/plugins'

const bar = courierAppBar('delhivery')

/**
 * The Delhivery app bar (Figma 928:11256): "API key working · last tracking update 3 min ago"
 * and the parcels in transit on the Shipments row. The shared courier bar (`courierAppBar`).
 */
export function delhiveryAppBar(
  ctx: AppBarContext,
  now: Date = new Date(),
): Promise<AppBarSummary | null> {
  return bar(ctx, now)
}
