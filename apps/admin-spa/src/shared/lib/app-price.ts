/** A plan's name as the App Store and install page print it ("Included in your Growth plan"). */
const PLAN_NAMES: Record<string, string> = {
  starter: 'Starter',
  growth: 'Growth',
  pro: 'Pro',
  scale: 'Scale',
}

export function planName(plan: string): string {
  return PLAN_NAMES[plan] ?? plan.charAt(0).toUpperCase() + plan.slice(1)
}
