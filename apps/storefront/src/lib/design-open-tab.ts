/**
 * Customize's canvas: a Tab block (or anything inside one) picked in the editor is shown, its tab
 * opened as a shopper's click would (`KitTabs`). Browser only; no React.
 */

let opening = false

/** Whether the click now on its way is this file's own, which picks nothing in the editor. */
export const isOpeningTab = () => opening

/** Opens every closed tab around `el`, the outer ones first. */
export function openTabsAround(el: Element | null): void {
  const panels: Element[] = []
  for (let at = el; at; at = at.parentElement)
    if (at.getAttribute('role') === 'tabpanel') panels.unshift(at)
  for (const panel of panels) {
    const box = panel.parentElement
    const row = box?.previousElementSibling
    const list = row?.matches('[role="tablist"]') ? row : row?.querySelector('[role="tablist"]')
    const tab = box && list?.querySelectorAll('[role="tab"]')[[...box.children].indexOf(panel)]
    if (!(tab instanceof HTMLElement) || tab.getAttribute('aria-selected') === 'true') continue
    opening = true
    try {
      tab.click()
    } finally {
      opening = false
    }
  }
}
