/**
 * Whether a storefront request draws Customize's design mode (`x-theme-design-mode`: editor-only
 * hints such as a Menu block's "Pick a menu"). It needs a valid preview and
 * `?theme-design-mode=1`, and must come from the editor's frame: either the frame's own page load
 * (`Sec-Fetch-Dest: iframe`) or that page fetching itself again. The second is how the frame
 * redraws after a section is added, removed or moved (`router.refresh()` in
 * `own-design-canvas.ts`): a same-origin `fetch` (`Sec-Fetch-Dest: empty`,
 * `Sec-Fetch-Site: same-origin`), not an `iframe` load. The proxy cannot look for the `RSC` header
 * instead: Next.js strips its flight headers (and `_rsc`) before the proxy runs. Without this every
 * such redraw dropped design mode and the footer's menus with no links vanished. Pure.
 */
export function isDesignModeRequest(input: {
  /** A preview token was given and checks out for this store. */
  preview: boolean
  /** `?theme-design-mode=1` on the URL. */
  param: boolean
  /** `Sec-Fetch-Dest: iframe`. */
  inFrame: boolean
  /** `Sec-Fetch-Dest: empty` with `Sec-Fetch-Site: same-origin`: the page fetching itself. */
  ownFetch: boolean
}): boolean {
  return input.preview && input.param && (input.inFrame || input.ownFetch)
}
