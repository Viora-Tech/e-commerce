/**
 * Whether a storefront request draws Customize's design mode (`x-theme-design-mode`: editor-only
 * hints such as a Menu block's "Pick a menu"). It needs a valid preview and
 * `?theme-design-mode=1`, and must come from the editor's frame: either the frame's own page load
 * (`Sec-Fetch-Dest: iframe`) or that page fetching itself again. The second is how the frame
 * redraws after a section is added, removed or moved (`router.refresh()` in
 * `own-design-canvas.ts`): a React Server Components fetch (`RSC` header), whose destination is
 * `empty`, not `iframe`. Without it every such redraw dropped design mode and the footer's
 * menus with no links vanished. Pure.
 */
export function isDesignModeRequest(input: {
  /** A preview token was given and checks out for this store. */
  preview: boolean
  /** `?theme-design-mode=1` on the URL. */
  param: boolean
  /** `Sec-Fetch-Dest: iframe`. */
  inFrame: boolean
  /** The `RSC` header: the page's own Server Components refetch. */
  rsc: boolean
}): boolean {
  return input.preview && input.param && (input.inFrame || input.rsc)
}
