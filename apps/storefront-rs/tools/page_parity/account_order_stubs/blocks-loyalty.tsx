// `@commerce/blocks/loyalty` for the Points page generator: the v2 cards are drawn only for a
// program member, whose page Rust hands back (`points:member`); the cases never reach them.
const never = (): never => {
  throw new Error('drawn only on pages Rust hands back')
}
export const LoyaltyCodesList = never
export const LoyaltyEarnList = never
export const LoyaltyReferralCard = never
export const LoyaltyRewardList = never
export const LoyaltyTierCard = never
export const loyaltyStyleVars = never
export const loyaltyWidgetContent = { rewards: { title: '' } }
export const recordLoyaltyVisit = never
export const resolveLoyaltyWidgetSettings = never
export type LoyaltyMemberView = never
export type LoyaltyView = never
