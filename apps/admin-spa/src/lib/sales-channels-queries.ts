/**
 * What the Sales channels pages read before they render: the same calls the Next server pages
 * make (apps/admin/src/app/(admin)/sales-channels/**), as React-free query options. A read that
 * fails comes back as its reason (`read` from server-read), so the page can say why.
 */
import { isLive, isMetaChannel, type MetaChannel } from '@commerce/core/sales-channels'
import { failed, read } from '@/components/sales-channels/server-read'
import { api } from '@/lib/api-client'
import { inboxDays } from '@/lib/inbox-days'
import { storefrontOrigin } from '@/lib/storefront-origin'
import { queryKeys } from './query-keys'

/** Agentic sales: the overview and the knowledge counts. */
export function agenticQuery() {
  return {
    queryKey: queryKeys.salesChannels.agentic,
    queryFn: async () => {
      const [data, knowledge] = await Promise.all([
        read(api.salesChannels.agentic(undefined)),
        read(api.salesChannels.knowledge(undefined)),
      ])
      return { data, knowledge: failed(knowledge) ? null : knowledge.counts }
    },
  }
}

/** Agent controls and the collections they can limit to. */
export function controlsQuery() {
  return {
    queryKey: queryKeys.salesChannels.controls,
    queryFn: async () => {
      const [view, collections] = await Promise.all([
        read(api.salesChannels.controls(undefined)),
        api.collections.list(undefined).catch(() => []),
      ])
      return { view, collections: collections.map((c) => ({ id: c.id, title: c.title })) }
    },
  }
}

/** The agentic knowledge base. */
export function agenticKnowledgeQuery() {
  return {
    queryKey: queryKeys.salesChannels.knowledge,
    queryFn: () => read(api.salesChannels.knowledge(undefined)),
  }
}

/** Catalog readiness, and whether Write with AI can fix it in bulk. */
export function readinessQuery() {
  return {
    queryKey: queryKeys.salesChannels.readiness,
    queryFn: async () => {
      const [report, ai] = await Promise.all([
        read(api.salesChannels.readiness(undefined)),
        api.ai.status(undefined).catch(() => null),
      ])
      return { report, aiBulk: ai?.bulkWriter ?? false }
    },
  }
}

/** `/social/meta` is Facebook, Instagram and WhatsApp on one page; Google keeps its own. */
export const META = 'meta'

const loadSocial = (channel: MetaChannel | 'google') => read(api.salesChannels.social({ channel }))

/**
 * One social page (`meta` or `google`) and the catalog issues. With no Meta tab asked for, it
 * opens on the first Meta surface that is on, as the Next page does.
 */
export function socialQuery(channel: typeof META | 'google', surface: string | undefined) {
  const asked = isMetaChannel(surface) ? surface : null
  return {
    queryKey: queryKeys.salesChannels.social(channel, asked),
    queryFn: async () => {
      const [first, readiness] = await Promise.all([
        loadSocial(channel === META ? (asked ?? 'facebook') : 'google'),
        api.salesChannels.readiness(undefined).catch(() => null),
      ])
      const on = failed(first)
        ? undefined
        : first.meta.find((s) => isLive(s.state) && s.state.status !== 'disconnected')
      const data =
        channel === META && !asked && on && !failed(first) && on.channel !== first.channel
          ? await loadSocial(on.channel)
          : first
      return { data, issues: readiness?.issues ?? [] }
    },
  }
}

/** The Inbox settings: every Inbox page reads them first (installed? readable?). */
export function inboxSettingsQuery() {
  return {
    queryKey: queryKeys.salesChannels.inboxSettings,
    queryFn: () => read(api.inbox.settings.get(undefined)),
  }
}

/** Inbox › Agent: the settings and the training progress together. */
export function inboxAgentQuery() {
  return {
    queryKey: queryKeys.salesChannels.inboxAgent,
    queryFn: () =>
      read(
        Promise.all([api.inbox.settings.get(undefined), api.inbox.training.progress(undefined)]),
      ),
  }
}

/** Inbox › Agent › Practice: the training progress. */
export function inboxTrainingQuery() {
  return {
    queryKey: queryKeys.salesChannels.inboxTraining,
    queryFn: () => read(api.inbox.training.progress(undefined)),
  }
}

/** The Inbox home for `?days=`: settings, then counts, metrics and quick replies. */
export function inboxHomeQuery(daysParam: string | string[] | undefined) {
  const days = inboxDays(daysParam)
  return {
    queryKey: queryKeys.salesChannels.inboxHome(days),
    queryFn: async () => {
      const view = await read(api.inbox.settings.get(undefined))
      // The home's own reads only once the app is known to be there and readable.
      const home = failed(view)
        ? view
        : await read(
            Promise.all([
              api.inbox.counts(undefined),
              api.inbox.metrics({ days }),
              api.inbox.quickReplies.list(undefined),
              storefrontOrigin(),
            ]),
          )
      return { days, view, home }
    },
  }
}
