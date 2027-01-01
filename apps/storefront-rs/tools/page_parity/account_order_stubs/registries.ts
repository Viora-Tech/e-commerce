// No installed app adds a document link in these cases (Rust hands those orders back).
export const getRegistries = () => ({ orderLinks: async () => [] })
