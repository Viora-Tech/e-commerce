/** SOURCE OF TRUTH: `@commerce/core/inbox` — WHAT: the pure half of Inbox (word lists, settings schema and availability, access and spam rules) / WHY: admin and storefront client components import it without pulling the database driver into the browser. */

export * from './ai-rules'
export * from './connection'
export * from './constants'
export * from './knowledge-rules'
export * from './rules'
export * from './settings'
export * from './training'
export * from './whatsapp-template-fill'
export * from './whatsapp-window'
export * from './widget'
