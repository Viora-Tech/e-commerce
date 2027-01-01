/**
 * WHAT:  whether the Cart drawer's Custom CSS box holds plain text instead of CSS.
 * WHY:   a merchant typed "Don't Sleep On It, Shop Now!" there; it never reaches shoppers, so
 *        the box warns and points to Custom HTML or Announcements (owner, 12 Dec 2026).
 * WHERE: panel-code (Custom code › Custom CSS).
 */

/** Text with no rule block (`{`): plain words, not CSS. Empty is fine. */
export const looksLikeText = (css: string): boolean => css.trim() !== '' && !css.includes('{')
