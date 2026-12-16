/**
 * Opens one tab of a Tabs block on the canvas, as a shopper's click would, so the tab picked in
 * the settings panel is the one shown. Plain DOM logic with no JSX.
 */
export function openTabOnCanvas(blockId: string, index: number): void {
  const doc = document.querySelector<HTMLIFrameElement>('#main iframe')?.contentDocument
  const block = doc?.querySelector(`[data-block-id="${CSS.escape(blockId)}"]`)
  block?.querySelectorAll<HTMLElement>('[role="tab"]')[index]?.click()
}
