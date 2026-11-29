import { sanitizeEmbedHtml } from '../../embed-sanitize'
import { scopedDrawerCss } from './cart-upsell-styles'

type CartDrawerCustomProps = {
  custom: { css: string; html: string }
}

/**
 * The merchant's Custom HTML and Custom CSS (Upcart's Settings tabs): the HTML cleaned with the
 * Embed element's allow-list (no scripts, styles, handlers or forms), the CSS scoped to the
 * drawer so it never reaches the rest of the page.
 */
export default function CartDrawerCustom({ custom }: CartDrawerCustomProps) {
  // Render logic
  const css = scopedDrawerCss(custom.css)
  const html = custom.html.trim() ? sanitizeEmbedHtml(custom.html) : ''
  return (
    <>
      {/* biome-ignore lint/security/noDangerouslySetInnerHtml: scoped and cleaned by scopedDrawerCss */}
      {css ? <style dangerouslySetInnerHTML={{ __html: css }} /> : null}
      {html ? (
        <div
          className="cu-custom px-4 py-2 text-[0.8125rem] text-(--cu-ink)"
          // biome-ignore lint/security/noDangerouslySetInnerHtml: cleaned by sanitizeEmbedHtml
          dangerouslySetInnerHTML={{ __html: html }}
        />
      ) : null}
    </>
  )
}
