// The case's document links (`links` in gen_account_order.tsx), as an installed app would add them.
export const getRegistries = () => ({
  orderLinks: async () => (globalThis as { __links?: { label: string; url: string }[] }).__links ?? [],
})
