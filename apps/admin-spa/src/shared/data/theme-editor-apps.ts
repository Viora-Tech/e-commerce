/**
 * The theme editor's copy for an imported Shopify theme's apps and scripts: app blocks none of our
 * apps draws, the Shopify app embeds the theme was saved with, and the canvas that runs the
 * theme's own scripts on the store's own address.
 */
export const themeEditorAppsContent = {
  /** The canvas placeholder for an app block we have no app for. */
  missingBlock: (name: string) => `App block: ${name} (not available)`,
  /** Apps panel: the Shopify app embeds in the imported theme's settings. */
  importedEmbeds: 'From your Shopify theme',
  importedEmbedsNote:
    'App embeds the theme had on Shopify. They stay in the theme; the ones we have an app for are drawn by that app.',
  embedOurs: (app: string) => `Shown by ${app}`,
  embedMissing: 'Not available',
  embedOff: 'Off in the theme',
  /**
   * The ⋯ menu switch: the canvas is the real store page (on by default), with the theme's own
   * scripts running; off goes back to the older drawn canvas.
   */
  scripts: 'Real store page',
  scriptsStop: 'Back to editing',
  scriptsOn:
    'The canvas is your real store page, with your theme’s own scripts running, so pre-order, prices, sliders and menus look exactly as shoppers see them.',
  scriptsOff: 'Back to the editing canvas.',
  scriptsNote: 'Click a section to edit it. Theme settings you have not saved show after Save.',
  scriptsFrame: 'Store page with theme scripts',
  /** The top bar's arrow (Figma 1229:163 on, 1230:163 off). */
  inspector: 'Inspector',
  inspectorOn:
    'Inspector on: click a section on the page to select it. Press to follow links instead.',
  inspectorOff: 'Inspector off: links work like on your store. Press to select sections again.',
  inspectorHint: 'Inspector off · links work like the store. Turn the arrow back on to select.',
}
