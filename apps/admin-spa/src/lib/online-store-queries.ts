/**
 * What the Online store pages read before they render: the same calls the Next server pages
 * make (apps/admin/src/app/(admin)/online-store/**), as React-free query options. Reads the
 * Next pages turn into "Could not load …" (`loadFailure`) come back as `{ failed }` data here.
 */
import { type Permission, permissions } from '@commerce/core/permissions'
import { activeStoreName } from '@/lib/active-store-name'
import { api } from '@/lib/api-client'
import { customizeHref } from '@/lib/customize-href'
import { loadFailure, orMissingOrFailed } from '@/lib/load-failure'
import { storefrontOrigin } from '@/lib/storefront-origin'
import { orGone } from './load-guards'
import { queryKeys } from './query-keys'

/** The theme library, what this member may do with it, and the cards around it. */
export function themesLibraryQuery() {
  return {
    queryKey: queryKeys.onlineStore.themes,
    queryFn: async () => {
      const [themes, me, holds, prefs, performance, origin] = await Promise.all([
        api.themes.list(undefined).catch(loadFailure),
        api.staff.me({}).catch(() => null),
        // Members without Rollouts: read just see no chips.
        api.rollouts.holds(undefined).catch(() => null),
        api.store.getPreferences(undefined).catch(() => null),
        api.themes.webPerformance(undefined).catch(() => null),
        storefrontOrigin(),
      ])
      const granted = new Set<Permission>(me?.isOwner ? [] : (me?.permissions ?? []))
      return {
        themes,
        origin,
        canPublish: me?.isOwner === true || granted.has(permissions.ONLINE_STORE_PUBLISH),
        // Theme packs (Zero Drift…), turned on per theme: owners and administrators only.
        canManagePacks: me?.isOwner === true || granted.has(permissions.SETTINGS_MANAGE),
        holds: holds?.themes,
        passwordOn: prefs?.password.enabled === true,
        performance,
      }
    },
  }
}

/** A theme's import report and the theme itself; null parts when not imported or missing. */
export function themeImportQuery(id: string) {
  return {
    queryKey: queryKeys.onlineStore.themeImport(id),
    queryFn: async () => {
      const [found, theme, origin] = await Promise.all([
        api.themes.import.report({ id }).catch(orMissingOrFailed),
        api.themes.get({ id }).catch(orMissingOrFailed),
        storefrontOrigin(),
      ])
      return { found, theme, origin }
    },
  }
}

/** What this store still lacks for an uploaded theme, and the theme itself. */
export function themeUploadedQuery(id: string) {
  return {
    queryKey: queryKeys.onlineStore.themeUploaded(id),
    queryFn: async () => {
      const [needs, theme, origin] = await Promise.all([
        api.themes.checkNeeds({ id }).catch(orMissingOrFailed),
        api.themes.get({ id }).catch(orMissingOrFailed),
        storefrontOrigin(),
      ])
      return { needs, theme, origin }
    },
  }
}

/** The live theme's page template suffixes (`page.contact`), for the page form's Template. */
async function pageSuffixes(themes: { id: string; role: string }[]) {
  const live = themes.find((t) => t.role === 'main')
  const templates = live
    ? await api.themes.templates.list({ themeId: live.id }).catch(() => [])
    : []
  return {
    live,
    suffixes: templates.filter((t) => t.template === 'page' && t.suffix).map((t) => t.suffix),
  }
}

/** The Pages list's banner ("Store access is restricted") and the store's address. */
export function pagesListQuery() {
  return {
    queryKey: queryKeys.onlineStore.pages,
    queryFn: async () => {
      // A failed read just leaves the banner off.
      const [prefs, origin] = await Promise.all([
        api.store.getPreferences(undefined).catch(() => null),
        storefrontOrigin(),
      ])
      return { passwordOn: prefs?.password.enabled === true, origin }
    },
  }
}

/** One page (null when missing) or a new one, with what its form offers. */
export function pageFormQuery(id: string | null) {
  return {
    queryKey: queryKeys.onlineStore.page(id),
    queryFn: async () => {
      const [page, themes, list, storeName, origin] = await Promise.all([
        id ? api.pages.get({ id }).catch(orGone) : null,
        api.themes.list(undefined).catch(() => []),
        // The list's order (newest first) gives Shopify's previous and next page arrows.
        id ? api.pages.list(undefined).catch(() => []) : [],
        activeStoreName(),
        storefrontOrigin(),
      ])
      const { live, suffixes } = await pageSuffixes(themes)
      const at = page ? list.findIndex((p) => p.id === page.id) : -1
      return {
        page: page ?? null,
        suffixes,
        contentHref: page ? customizeHref(live?.id ?? null, page) : undefined,
        storeName,
        origin,
        neighbours: {
          previous: at > 0 ? (list[at - 1]?.id ?? null) : null,
          next: at >= 0 ? (list[at + 1]?.id ?? null) : null,
        },
      }
    },
  }
}

/** The old page builder's address: where the page's template opens in Customize; null when missing. */
export function pageContentQuery(id: string) {
  return {
    queryKey: queryKeys.onlineStore.pageContent(id),
    queryFn: async () => {
      const [page, themes] = await Promise.all([
        api.pages.get({ id }).catch(() => null),
        api.themes.list(undefined).catch(() => []),
      ])
      return page ? customizeHref(themes.find((t) => t.role === 'main')?.id ?? null, page) : null
    },
    staleTime: 0,
  }
}

/** Preferences: the form's values, the store's name and address, the owner's preview token. */
export function preferencesQuery() {
  return {
    queryKey: queryKeys.onlineStore.preferences,
    queryFn: async () => {
      const [prefs, storeName, me, origin] = await Promise.all([
        api.store.getPreferences(undefined).catch(loadFailure),
        // A blank home page title falls back to this name on the storefront, so the share card uses it.
        activeStoreName(),
        api.staff.me({}).catch(() => null),
        storefrontOrigin(),
      ])
      // Faster product pages (beta) is the owner's alone: only they get the card and its preview link.
      const hono = me?.isOwner ? await api.honoPreview.token(undefined).catch(() => null) : null
      return { prefs, storeName, origin, honoPreviewToken: hono?.token ?? null }
    },
  }
}

/** The SEO report and whether the AI bulk writer is on. */
export function seoReportQuery() {
  return {
    queryKey: queryKeys.onlineStore.seo,
    queryFn: async () => {
      const [report, ai] = await Promise.all([
        api.seo.report(undefined).catch(loadFailure),
        api.ai.status(undefined).catch(() => null),
      ])
      return { report, aiBulk: ai?.bulkWriter ?? false }
    },
  }
}

/** Search opportunities and whether the AI product writer is on. */
export function seoAssistantQuery() {
  return {
    queryKey: queryKeys.onlineStore.seoAssistant,
    queryFn: async () => {
      const [view, ai] = await Promise.all([
        api.seo.assistant(undefined).catch(loadFailure),
        api.ai.status(undefined).catch(() => null),
      ])
      return { view, aiOn: ai?.productWriter ?? false }
    },
  }
}

/** Customize theme: the theme and everything the editor opens with; theme null when missing. */
export function themeEditorQuery(id: string) {
  return {
    queryKey: queryKeys.onlineStore.themeEditor(id),
    queryFn: async () => {
      const [theme, me, apps, themes, aiStatus, liquidInfo, prefs, origin] = await Promise.all([
        api.themes.get({ id }).catch(() => null),
        api.staff.me({}).catch(() => null),
        api.apps.list(undefined).catch(() => []),
        api.themes.list(undefined).catch(() => []),
        api.ai.status(undefined).catch(() => null),
        // Imported themes: schemas and head with the page, so the canvas renders on first paint
        // instead of after the editor's own round trip (#1314). Undefined lets the editor ask.
        api.themes.import.editor({ themeId: id }).catch(() => undefined),
        // Online Store › Preferences: which editor this store opens (`editor.engine`, default Puck).
        api.store.getPreferences(undefined).catch(() => null),
        storefrontOrigin(),
      ])
      return { theme, me, apps, themes, aiStatus, liquidInfo, engine: prefs?.editor.engine, origin }
    },
    // The editor keeps its own state; a return visit reads the theme afresh.
    staleTime: 0,
  }
}

/** Edit code: the theme (null when missing) and the store's address. */
export function themeCodeQuery(id: string) {
  return {
    queryKey: queryKeys.onlineStore.themeCode(id),
    queryFn: async () => {
      const [theme, origin] = await Promise.all([
        api.themes.get({ id }).catch(() => null),
        storefrontOrigin(),
      ])
      return { theme, origin }
    },
    staleTime: 0,
  }
}
