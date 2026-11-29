import { scopedDrawerCss } from './cart-upsell-styles'

type CartDrawerCustomProps = {
  custom: { css: string; html: string }
  /** The editor's live preview: the HTML is unsaved, so it shows in a sandboxed frame. */
  preview?: boolean | undefined
}

/**
 * The merchant's Custom HTML and Custom CSS (Upcart's Settings tabs), the CSS scoped to the drawer
 * so it never reaches the rest of the page. The storefront's HTML was already cleaned on the
 * server with the Embed element's allow-list (`cleanCustomHtml` in core, on save and on every
 * read), so `sanitize-html` never ships to the browser. The editor's preview shows unsaved HTML,
 * so it goes into a frame with an empty sandbox, where no script or handler can run.
 */
export default function CartDrawerCustom({ custom, preview }: CartDrawerCustomProps) {
  // Render logic
  const css = scopedDrawerCss(custom.css)
  const html = custom.html.trim()
  return (
    <>
      {/* biome-ignore lint/security/noDangerouslySetInnerHtml: scoped by scopedDrawerCss */}
      {css ? <style dangerouslySetInnerHTML={{ __html: css }} /> : null}
      {html && preview ? (
        <iframe
          title="Custom HTML"
          sandbox=""
          srcDoc={html}
          className="mx-4 my-2 h-24 w-[calc(100%-2rem)] border-0 bg-transparent"
        />
      ) : null}
      {html && !preview ? (
        <div
          className="cu-custom px-4 py-2 text-[0.8125rem] text-(--cu-ink)"
          // biome-ignore lint/security/noDangerouslySetInnerHtml: cleaned on the server by cleanCustomHtml
          dangerouslySetInnerHTML={{ __html: html }}
        />
      ) : null}
    </>
  )
}
