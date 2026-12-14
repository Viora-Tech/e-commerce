'use client'

import {
  ALTERNATE_KINDS,
  type AlternateKind,
  type TemplateKind,
  templateName,
} from '@commerce/core/theme'
import {
  editorGlyphs,
  Home,
  type IconComponent,
  Lock,
  Plus,
  ShoppingCart,
  UserCircle,
} from '@commerce/ui/icons'
import { cn } from '@commerce/ui/lib/utils'
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from '@commerce/ui/shadcn/command'
import { customizeContent } from '@/data/customize'
import { useCopy } from '@/hooks/use-copy'
import { CHROME_META } from '@/lib/customize-chrome'
import { routes } from '@/lib/routes'
import type { useTemplateManager } from '@/lib/use-template-manager'
import TemplateAlternateMenu, { type AlternateAction } from './template-alternate-menu'
import type { TemplateRef } from './template-picker'

type TemplateListProps = {
  value: TemplateRef
  /** Stored alternates of this theme, by kind. */
  alternates: { template: string; suffix: string }[]
  /** The host's template manager: usage counts and rename / duplicate / delete. */
  manager: ReturnType<typeof useTemplateManager>
  onPick: (ref: TemplateRef) => void
  /** Kind is the group "Create template" was clicked in, when it supports alternates. */
  onCreate: (kind: AlternateKind) => void
  /** Before an alternate's action runs (the picker closes its popover). */
  onAction?: (() => void) | undefined
  /** Fills its panel (the Pages rail panel) instead of sizing to a popover. */
  fill?: boolean | undefined
}

/**
 * Shopify's page list (Figma "Editor sidebars · Shopify copy", frame 11): the search first, then
 * 2rem rows with the kind's glyph, groups split by thin lines, the open page on a grey fill
 * rather than ticked. The kinds' own headings stay for screen readers only.
 */
const LOOK =
  'bg-transparent **:data-[slot=command-input-wrapper]:p-0 **:data-[slot=input-group]:h-8! **:data-[slot=input-group]:rounded-lg! **:data-[slot=command-group]:p-0 **:[[cmdk-group-heading]]:sr-only'
const ITEM =
  'min-h-8 rounded-md px-2 text-caption font-normal data-[checked=true]:bg-muted data-[checked=true]:font-medium [&>svg:last-child]:hidden'

/** Shopify's groups, split by lines: home and the catalogue, cart and checkout, content, the rest. */
const GROUPS: readonly (readonly (TemplateKind | 'checkout')[])[] = [
  ['home', 'product', 'collection'],
  ['cart', 'checkout'],
  ['page', 'blog', 'article'],
  ['search', 'not_found', 'account', 'login'],
]

/** Each kind's glyph, from the editor set (Hugeicons). */
const KIND_ICONS: Record<TemplateKind, IconComponent> = {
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

/** The first kind of a group (the content group adds New page). */
const key0 = (group: readonly string[]) => group[0]

const isAlternateKind = (key: TemplateKind): key is AlternateKind =>
  (ALTERNATE_KINDS as readonly string[]).includes(key)

/** "Used by 2 products", or nothing when no resource uses the alternate. */
export function usedLabel(
  manager: ReturnType<typeof useTemplateManager>,
  kind: AlternateKind,
  suffix: string,
  copy: typeof customizeContent.templates,
): string {
  const n = manager.usedBy(kind, suffix)
  return n > 0 ? copy.usedBy(n, kind) : ''
}

/**
 * Every page and template of the theme to jump between: a search, the pages (home, cart,
 * search, 404) and the templates with their alternates, each kind with "Create template". Each
 * alternate shows how many resources use it and has a small manager (rename, duplicate,
 * delete); the default template has none. The top bar's template picker and the Pages panel
 * share it, and each renders `TemplateManagerDialogs` for its manager; the picker's popover adds
 * "New page" under the content group.
 */
export default function TemplateList({
  value,
  alternates,
  manager,
  onPick,
  onCreate,
  onAction,
  fill,
}: TemplateListProps) {
  // Hooks
  const copy = useCopy(customizeContent.templates)
  const panels = useCopy(customizeContent.panels)

  // Event handlers
  const openCheckout = () => {
    onAction?.()
    const here = `${window.location.pathname}${window.location.search}`
    // A full load, so an edit still waiting to be written asks before leaving.
    window.location.assign(`${routes.settings.checkoutEditor()}?from=${encodeURIComponent(here)}`)
  }
  const handleAction = (kind: AlternateKind, suffix: string, action: AlternateAction) => {
    onAction?.()
    if (action === 'duplicate') void manager.duplicate(kind, suffix)
    else manager.setPending({ action, kind, suffix })
  }

  // Render logic
  return (
    <Command className={cn(LOOK, fill ? 'min-h-0 flex-1 p-0 px-4' : 'p-2')}>
      <CommandInput placeholder={copy.search} aria-label={copy.search} />
      <CommandList className={cn('pt-1', fill ? 'max-h-none flex-1 pb-4' : 'max-h-[27rem]')}>
        <CommandEmpty>{copy.empty}</CommandEmpty>
        {GROUPS.map((group, index) => (
          <div key={group.join()} className={cn(index > 0 && 'mt-1 border-t border-border pt-1')}>
            {group.map((key) => {
              if (key === 'checkout') {
                // Checkout is not a theme template: it opens the Checkout editor (Settings →
                // Checkout), whose exit comes back here.
                return (
                  <CommandGroup key={key} heading={panels.checkout}>
                    <CommandItem value={panels.checkout} onSelect={openCheckout} className={ITEM}>
                      <ShoppingCart aria-hidden weight="regular" />
                      <span className="min-w-0 flex-1 truncate">{panels.checkout}</span>
                      <span className={`shrink-0 ${CHROME_META}`}>{panels.checkoutHint}</span>
                    </CommandItem>
                  </CommandGroup>
                )
              }
              const own = alternates.filter((a) => a.template === key && a.suffix)
              const Icon = KIND_ICONS[key]
              return (
                <CommandGroup key={key} heading={copy.names[key]}>
                  <CommandItem
                    value={`${copy.names[key]} ${own.length > 0 ? copy.default : ''}`}
                    data-checked={value.key === key && value.suffix === '' ? 'true' : undefined}
                    onSelect={() => onPick({ key, suffix: '' })}
                    className={ITEM}
                  >
                    <Icon aria-hidden weight="regular" />
                    <span className="min-w-0 flex-1 truncate">{copy.names[key]}</span>
                    {isAlternateKind(key) ? (
                      <span className={`shrink-0 ${CHROME_META}`}>{copy.default}</span>
                    ) : null}
                  </CommandItem>
                  {isAlternateKind(key)
                    ? own.map((a) => {
                        const used = usedLabel(manager, key, a.suffix, copy)
                        return (
                          <CommandItem
                            key={templateName(key, a.suffix)}
                            value={`${copy.names[key]} ${a.suffix}`}
                            data-checked={
                              value.key === key && value.suffix === a.suffix ? 'true' : undefined
                            }
                            onSelect={() => onPick({ key, suffix: a.suffix })}
                            className={`${ITEM} pl-8`}
                          >
                            <span className="min-w-0 truncate">{a.suffix}</span>
                            {used ? (
                              <span className={`shrink-0 ${CHROME_META}`}>{used}</span>
                            ) : null}
                            <TemplateAlternateMenu
                              name={copy.alternate(copy.names[key], a.suffix)}
                              onAction={(action) => handleAction(key, a.suffix, action)}
                            />
                          </CommandItem>
                        )
                      })
                    : null}
                  {isAlternateKind(key) ? (
                    <CommandItem
                      value={`${copy.names[key]} ${copy.create}`}
                      onSelect={() => onCreate(key)}
                      className={`${ITEM} pl-8 text-muted-foreground`}
                    >
                      <Plus aria-hidden />
                      {copy.create}
                    </CommandItem>
                  ) : null}
                </CommandGroup>
              )
            })}
            {key0(group) === 'page' && !fill ? (
              // cmdk sorts items within their group, so this one has its own.
              <CommandGroup>
                <CommandItem
                  value={panels.newPage}
                  onSelect={() => onCreate('page')}
                  className={`${ITEM} text-muted-foreground`}
                >
                  <Plus aria-hidden />
                  {panels.newPage}
                </CommandItem>
              </CommandGroup>
            ) : null}
          </div>
        ))}
      </CommandList>
    </Command>
  )
}
