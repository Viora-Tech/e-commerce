/** SOURCE OF TRUTH: ThemeLibraryError — The theme library's error: its own file so `templates.ts` can throw it without importing the library (which imports templates). */
import { CommerceError } from '../errors'

export type ThemeLibraryErrorCode =
  | 'THEME_NOT_FOUND'
  | 'THEME_LIVE'
  | 'THEME_LIMIT'
  | 'THEME_NAME_INVALID'
  /** A connected setting reads a dynamic source it cannot have. */
  | 'THEME_SOURCE_INVALID'
  /** A "My sections" entry breaks a rule (name, size, how many). */
  | 'THEME_SECTION_INVALID'
  /** An uploaded Shopify theme zip that cannot be imported. */
  | 'THEME_IMPORT_INVALID'
  /** A file saved in Edit code that does not read (JSON, Liquid, CSS) or may not be changed. */
  | 'THEME_CODE_INVALID'

export class ThemeLibraryError extends CommerceError {
  declare readonly code: ThemeLibraryErrorCode
  constructor(code: ThemeLibraryErrorCode, message: string) {
    super(code, message)
  }
}
