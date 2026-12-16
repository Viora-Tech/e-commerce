import type { TemplateKind } from '@commerce/core/theme'
import { editorGlyphs, Home, type IconComponent, Lock, UserCircle } from '@commerce/ui/icons'

/** Each page kind's glyph, from the editor set (Hugeicons). */
export const KIND_ICONS: Record<TemplateKind, IconComponent> = {
  home: Home,
  product: editorGlyphs.package,
  collection: editorGlyphs.grid,
  page: editorGlyphs.page,
  blog: editorGlyphs.news,
  article: editorGlyphs.text,
  cart: editorGlyphs.cart,
  search: editorGlyphs.search,
  not_found: editorGlyphs.notFound,
  account: UserCircle,
  login: Lock,
}
