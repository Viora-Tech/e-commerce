import { richTextHtml } from '@commerce/core'
import { parseRichText } from '@commerce/richtext'
import { policyPageContent as copy } from '@/data/policies'

/**
 * A store policy (`/policies/<type>`) on a plain HTML page: what `PolicyPage` draws on the React
 * page (the title, when it last changed, the text), between the theme's own header and footer.
 * The text is our rich text (`parseRichText`, so plain text becomes paragraphs) as HTML (`richTextHtml`, the same writer the Rust storefront ports in
 * `src/rich.rs`) inside the theme's `.rte`; the page has no Tailwind, so the few layout rules are a
 * small scoped stylesheet. The Rust storefront writes the same bytes (`policy_main_html`).
 */

/** The React page's `flex flex-col gap-2 py-12` and `pb-6 text-small text-muted`, written out. */
const CSS =
  '.wc-policy{display:flex;flex-direction:column;gap:0.5rem;padding-top:3rem;padding-bottom:3rem}.wc-policy__updated{padding-bottom:1.5rem;font-size:0.875rem;color:var(--color-muted,#6b6b6e)}'

const escapeHtml = (v: string) =>
  v.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

type Policy = { title: string; body: unknown; updatedAt: Date | string }

/** The policy's `<main>` content. */
export function policyMainHtml(policy: Policy): string {
  return [
    `<style>${CSS}</style>`,
    '<article class="page-width wc-policy">',
    `<h1 class="section-title">${escapeHtml(policy.title)}</h1>`,
    `<p class="wc-policy__updated">${escapeHtml(copy.updated(new Date(policy.updatedAt)))}</p>`,
    `<div class="rte">${richTextHtml(parseRichText(policy.body))}</div>`,
    '</article>',
  ].join('')
}
