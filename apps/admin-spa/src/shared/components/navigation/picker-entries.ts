import { LinkIcon } from '@commerce/ui/icons'
import type { PickerEntry } from './link-picker-list'
import {
  CATEGORY_ICON,
  type DrillCategory,
  isDrill,
  LINK_CATEGORIES,
  type LinkCategory,
  type LinkOption,
  pastedUrl,
  TYPE_ICON,
} from './link-sources'

/** The picker words this builder needs, from `menuEditorContent.picker`. */
type Labels = {
  categories: Record<LinkCategory, string>
  back: string
  allCollections: string
  pasteLink: (url: string) => string
}

type PickerState = {
  level: 'root' | DrillCategory
  typed: boolean
  query: string
  results: LinkOption[]
  labels: Labels
  choose: (option: LinkOption) => void
  drill: (level: 'root' | DrillCategory) => void
}

/**
 * The link picker's rows for where it stands: a "Link to" row for a typed address, the root
 * categories, or Back plus the results of the open category (All collections first).
 */
export function pickerEntries({
  level,
  typed,
  query,
  results,
  labels,
  choose,
  drill,
}: PickerState) {
  const copy = { picker: labels }
  const roots = labels.categories
  const url = typed ? pastedUrl(query) : null
  const entries: PickerEntry[] = []
  if (url) {
    entries.push({
      key: 'paste',
      kind: 'paste',
      label: copy.picker.pasteLink(url),
      icon: LinkIcon,
      run: () => choose({ type: 'url', value: url, title: url }),
    })
  }
  if (level === 'root' && !(typed && query.trim())) {
    for (const c of LINK_CATEGORIES) {
      entries.push({
        key: c,
        kind: 'category',
        label: roots[c],
        icon: CATEGORY_ICON[c],
        drill: isDrill(c),
        run: () => (isDrill(c) ? drill(c) : choose({ type: c, title: roots[c] })),
      })
    }
  } else {
    if (level !== 'root') {
      entries.unshift({
        key: 'back',
        kind: 'back',
        label: copy.picker.back,
        run: () => drill('root'),
      })
    }
    const q = typed ? query.trim().toLowerCase() : ''
    if (level === 'collections' && copy.picker.allCollections.toLowerCase().includes(q)) {
      entries.push({
        key: 'all-collections',
        kind: 'option',
        label: copy.picker.allCollections,
        icon: CATEGORY_ICON.collections,
        run: () => choose({ type: 'collections', title: copy.picker.allCollections }),
      })
    }
    for (const option of results) {
      entries.push({
        key: `${option.type}:${option.value}`,
        kind: 'option',
        label: option.title,
        icon: TYPE_ICON[option.type],
        imageUrl: option.imageUrl,
        run: () => choose(option),
      })
    }
  }
  const optionCount = entries.filter((e) => e.kind === 'option').length
  return { entries, optionCount }
}
