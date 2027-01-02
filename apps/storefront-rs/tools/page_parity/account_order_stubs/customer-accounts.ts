// `@commerce/core/customer-accounts` for the Profile page generator: only the provider list.
export const SOCIAL_PROVIDERS = ['google', 'apple', 'facebook'] as const
export type SocialProvider = (typeof SOCIAL_PROVIDERS)[number]
