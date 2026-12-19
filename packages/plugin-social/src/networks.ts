/** SOURCE OF TRUTH: the Instagram and Facebook publish calls — WHAT: Instagram's container → status → media_publish flow (single picture or carousel) and a Facebook Page photo or multi-photo post / WHY: our scheduler decides when; these only say how, so every network behaves the same */
import { CommerceError } from '@commerce/core/errors'
import type { GraphClient } from './graph'
import { MetaGraphError } from './meta-error'

type PublishInput = {
  /** Instagram user id or Facebook Page id. */
  externalId: string
  token: string
  /** Public JPEG URLs, in order (at most 10). */
  imageUrls: string[]
  caption: string
}

export type PublishResult =
  | { state: 'published'; remoteId: string; permalink: string | null; usage: number }
  /** Instagram is still processing the container: try again in a minute, same container. */
  | { state: 'not_ready'; containerId: string; usage: number }

/** Instagram said the container failed or expired (after 24 hours): make a new one. */
export class ContainerGoneError extends CommerceError {
  constructor(readonly status: string) {
    super('CONTAINER_GONE', `Instagram container ${status}`)
  }
}

type InstagramDeps = {
  graph: GraphClient
  /** Saves a new container id at once, so a retry reuses it. */
  onContainer: (containerId: string) => Promise<void>
  /** Waits between status checks; tests pass a no-op. */
  sleep?: ((ms: number) => Promise<void>) | undefined
}

const POLLS = 5
const POLL_MS = 3_000
const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))

async function createContainer(deps: InstagramDeps, input: PublishInput): Promise<string> {
  const { graph } = deps
  const urls = input.imageUrls.slice(0, 10)
  if (!urls.length) throw new MetaGraphError('No picture to post', 400, 9004)
  if (urls.length === 1) {
    const { data } = await graph.post<{ id: string }>(`${input.externalId}/media`, input.token, {
      image_url: urls[0] as string,
      caption: input.caption,
    })
    return data.id
  }
  const children: string[] = []
  for (const url of urls) {
    const { data } = await graph.post<{ id: string }>(`${input.externalId}/media`, input.token, {
      image_url: url,
      is_carousel_item: 'true',
    })
    children.push(data.id)
  }
  const { data } = await graph.post<{ id: string }>(`${input.externalId}/media`, input.token, {
    media_type: 'CAROUSEL',
    children: children.join(','),
    caption: input.caption,
  })
  return data.id
}

/**
 * Publish to Instagram. `containerId` is the one saved by an earlier try, reused while it lives.
 * Pictures are usually ready at once; after five checks about 3 s apart the caller re-queues
 * the target rather than holding the worker.
 */
export async function publishInstagram(
  deps: InstagramDeps,
  input: PublishInput,
  containerId: string | null,
): Promise<PublishResult> {
  const { graph } = deps
  const sleep = deps.sleep ?? wait
  let container = containerId
  if (!container) {
    container = await createContainer(deps, input)
    await deps.onContainer(container)
  }
  let usage = 0
  let finished = false
  for (let i = 0; i < POLLS; i++) {
    const res = await graph.get<{ status_code?: string }>(container, input.token, {
      fields: 'status_code',
    })
    usage = Math.max(usage, res.usage)
    const status = res.data.status_code ?? 'FINISHED'
    if (status === 'FINISHED' || status === 'PUBLISHED') {
      finished = true
      break
    }
    if (status === 'ERROR' || status === 'EXPIRED') throw new ContainerGoneError(status)
    if (i < POLLS - 1) await sleep(POLL_MS)
  }
  if (!finished) return { state: 'not_ready', containerId: container, usage }
  const published = await graph.post<{ id: string }>(
    `${input.externalId}/media_publish`,
    input.token,
    { creation_id: container },
  )
  const link = await graph
    .get<{ permalink?: string }>(published.data.id, input.token, { fields: 'permalink' })
    .catch(() => null)
  return {
    state: 'published',
    remoteId: published.data.id,
    permalink: link?.data.permalink ?? null,
    usage: Math.max(usage, published.usage, link?.usage ?? 0),
  }
}

/** How many posts Meta counts for this Instagram account in the last 24 hours. */
export async function instagramQuotaUsage(
  graph: GraphClient,
  externalId: string,
  token: string,
): Promise<number | null> {
  const res = await graph
    .get<{ data?: { quota_usage?: number }[] }>(`${externalId}/content_publishing_limit`, token, {
      fields: 'quota_usage,config',
    })
    .catch(() => null)
  const usage = res?.data.data?.[0]?.quota_usage
  return typeof usage === 'number' ? usage : null
}

/** Publish to a Facebook Page: one photo, or unpublished photos attached to one feed post. */
export async function publishFacebook(
  graph: GraphClient,
  input: PublishInput,
): Promise<PublishResult> {
  const urls = input.imageUrls.slice(0, 10)
  let remoteId: string
  let usage = 0
  if (urls.length <= 1) {
    const res = await graph.post<{ id: string; post_id?: string }>(
      `${input.externalId}/photos`,
      input.token,
      urls[0] ? { url: urls[0], message: input.caption } : { message: input.caption },
    )
    remoteId = res.data.post_id ?? res.data.id
    usage = res.usage
  } else {
    const attached: Record<string, string> = {}
    for (const [i, url] of urls.entries()) {
      const photo = await graph.post<{ id: string }>(`${input.externalId}/photos`, input.token, {
        url,
        published: 'false',
      })
      attached[`attached_media[${i}]`] = JSON.stringify({ media_fbid: photo.data.id })
      usage = Math.max(usage, photo.usage)
    }
    const res = await graph.post<{ id: string }>(`${input.externalId}/feed`, input.token, {
      message: input.caption,
      ...attached,
    })
    remoteId = res.data.id
    usage = Math.max(usage, res.usage)
  }
  const link = await graph
    .get<{ permalink_url?: string }>(remoteId, input.token, { fields: 'permalink_url' })
    .catch(() => null)
  return {
    state: 'published',
    remoteId,
    permalink: link?.data.permalink_url ?? null,
    usage: Math.max(usage, link?.usage ?? 0),
  }
}
