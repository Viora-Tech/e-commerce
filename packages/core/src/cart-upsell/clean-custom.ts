/** SOURCE OF TRUTH: Cart drawer custom HTML cleaning — WHAT: `cleanCustomHtml` runs a drawer
 * config's Custom HTML through the Embed element's allow-list (`sanitizeEmbedHtml`) / WHY: the
 * storefront drawer is a client component, and `sanitize-html` must never reach a browser bundle
 * (blocks' richtext-server test), so the HTML is cleaned on the server when a draft is saved and
 * again whenever a stored config is read for the storefront. */
import { sanitizeEmbedHtml } from '@commerce/blocks/embed'
import type { CartDrawerConfig } from './schemas'

/** The config with its Custom HTML cleaned; the same object when there is no HTML. */
export function cleanCustomHtml(config: CartDrawerConfig): CartDrawerConfig {
  const html = config.custom.html
  if (!html.trim()) return config
  return { ...config, custom: { ...config.custom, html: sanitizeEmbedHtml(html) } }
}
