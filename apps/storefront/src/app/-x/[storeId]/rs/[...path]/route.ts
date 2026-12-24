import { withEvlog } from '@/lib/request-log'
import { answerFromRust } from '@/lib/storefront-rs/forward'

/**
 * The SEO files, Shopify's JSON and the product feeds answered by the Rust server
 * (`apps/storefront-rs`, `lib/storefront-rs`): the proxy rewrites them here only while
 * `STOREFRONT_RS_URL` is set. Anything Rust does not answer well is answered by Next's own
 * route, with `x-storefront-render: next` and the reason in `x-rust-fallback`.
 */
export const GET = withEvlog(answerFromRust)
export const HEAD = withEvlog(answerFromRust)
