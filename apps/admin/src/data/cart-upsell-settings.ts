/** Copy for the Cart drawer app's Settings page: the drawer's colours (the theme's, or the merchant's own) with a live preview, then Help. */

export const cartUpsellSettingsContent = {
  title: 'Settings',
  back: 'Cart drawer',
  openEditor: 'Open editor',
  saved: 'Drawer colours saved',
  failed: 'Could not save the drawer colours',
  loadFailed: 'Could not load the drawer colours',
  colours: {
    title: 'Drawer colours',
    intro:
      'The colours of your cart drawer: its buttons, the rewards bar and savings, and the background.',
    useTheme: 'Use theme colours',
    onHelp: 'On: the drawer copies your store theme. Change the theme and the drawer follows.',
    offHelp: 'Off: pick the drawer’s own colours below. Each one starts from your theme.',
    fromTheme: 'From your theme',
    yours: 'Your colours',
    reset: 'Reset to theme',
    changed: (hex: string) => `Changed · your theme has ${hex}`,
    hexInvalid: 'Use a colour like #1E3A8A',
    pick: (name: string) => `Pick the ${name} colour`,
    onNote: 'Turn it off to pick your own colours for the drawer.',
    offNote:
      'Text and lines in the drawer still follow your theme. Turn “Use theme colours” back on to match the theme again.',
    names: {
      button: 'Button',
      buttonText: 'Button text',
      savings: 'Progress bar & savings',
      background: 'Drawer background',
    },
  },
  preview: {
    title: 'Preview',
    theme: 'Theme colours',
    yours: 'Your colours',
    caption: 'A sample cart from your products. Change what the drawer shows in the editor.',
  },
}
