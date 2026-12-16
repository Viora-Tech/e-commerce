/** The theme editor's first-visit tips (frame 77). Hindi overlay: `data/hi/customize-tips.ts`. */
export const customizeTipsContent = {
  sections: {
    title: 'Pick what to edit',
    body: 'Sections and blocks of this page are listed here. Click one to see its settings on the right.',
  },
  settings: {
    title: 'Change its settings',
    body: 'The words, pictures and colours of what you picked are set here. The page shows each change as you make it.',
  },
  save: {
    title: 'Save your work',
    body: 'Your store shows your changes only after you save. On a draft theme, Publish is behind the arrow.',
  },
  count: (n: number, total: number) => `${n} of ${total}`,
  skip: 'Skip',
  next: 'Next',
  done: 'Done',
  /** In the ⋯ menu, beside Help. */
  again: 'Show tips again',
} as const
