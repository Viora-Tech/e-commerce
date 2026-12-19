/** SOURCE OF TRUTH: Social posting's Meta discovery — WHAT: Facebook Login for Business (configuration "Koomerce social"): the 30-second code becomes a token, then the shared Pages and their linked Instagram professional accounts are listed / WHY: one popup connects both networks; import-light so fetch-mocked tests load nothing else */
import { CommerceError } from '@commerce/core/errors'
import type { SocialMessageCode } from './copy'
import { GRAPH_BASE, graphClient, type SocialMetaApp } from './graph'
import { MetaGraphError } from './meta-error'

/** Permissions the "Koomerce social" configuration asks for (plan section 4.1). */
export const SOCIAL_PERMISSIONS = [
  'pages_show_list',
  'pages_read_engagement',
  'pages_manage_posts',
  'instagram_basic',
  'instagram_content_publish',
  'business_management',
] as const

/** A Page or Instagram account found behind the token, with the token it publishes with. */
type DiscoveredAccount = {
  network: 'facebook' | 'instagram'
  externalId: string
  pageId: string
  name: string
  username: string | null
  avatarUrl: string | null
  token: string
}

export type SocialDiscovery = {
  metaUserId: string
  accounts: DiscoveredAccount[]
  /** Pages shared without an Instagram professional account, for a plain-words note. */
  notes: { pageName: string; code: SocialMessageCode }[]
}

export class SocialConnectError extends CommerceError {
  constructor(
    override readonly code: SocialMessageCode,
    message: string,
  ) {
    super(code, message)
  }
}

type PagesResponse = {
  data?: {
    id: string
    name?: string
    access_token?: string
    picture?: { data?: { url?: string } }
    instagram_business_account?: {
      id: string
      username?: string
      name?: string
      profile_picture_url?: string
    }
  }[]
}

/** Step 1: the code from `FB.login` (`response_type: 'code'`) becomes the access token. */
async function exchangeSocialCode(
  fetchImpl: typeof fetch,
  app: SocialMetaApp,
  code: string,
): Promise<string> {
  const url = `${GRAPH_BASE}/oauth/access_token?${new URLSearchParams({
    client_id: app.appId,
    client_secret: app.appSecret,
    code,
  })}`
  let res: Response
  try {
    res = await fetchImpl(url, { signal: AbortSignal.timeout(30_000) })
  } catch {
    throw new MetaGraphError('Could not reach Meta', 0, null, null, true)
  }
  const body = (await res.json().catch(() => ({}))) as {
    access_token?: string
    error?: { message?: string; code?: number }
  }
  if (!res.ok || !body.access_token) {
    throw new MetaGraphError(
      body.error?.message?.slice(0, 300) ?? 'Meta did not return access. Try connecting again.',
      res.status,
      body.error?.code ?? null,
    )
  }
  return body.access_token
}

/**
 * Steps 1 and 2: exchange the code, then list the Pages the merchant shared and the Instagram
 * professional account linked to each. Each Page publishes with its Page token; its Instagram
 * account publishes through the same Page token on graph.facebook.com.
 */
export async function discoverSocialAccounts(
  fetchImpl: typeof fetch,
  app: SocialMetaApp,
  code: string,
): Promise<SocialDiscovery> {
  const token = await exchangeSocialCode(fetchImpl, app, code)
  const graph = graphClient(fetchImpl, app)
  const me = await graph.get<{ id?: string }>('me', token, { fields: 'id' })
  const pages = await graph.get<PagesResponse>('me/accounts', token, {
    fields:
      'id,name,access_token,picture{url},instagram_business_account{id,username,name,profile_picture_url}',
    limit: '100',
  })
  const accounts: DiscoveredAccount[] = []
  const notes: SocialDiscovery['notes'] = []
  for (const page of pages.data.data ?? []) {
    // A Page token is what publishes; a system user token without one cannot post to it.
    const pageToken = page.access_token || token
    const name = page.name ?? page.id
    accounts.push({
      network: 'facebook',
      externalId: page.id,
      pageId: page.id,
      name,
      username: null,
      avatarUrl: page.picture?.data?.url ?? null,
      token: pageToken,
    })
    const ig = page.instagram_business_account
    if (ig?.id) {
      accounts.push({
        network: 'instagram',
        externalId: ig.id,
        pageId: page.id,
        name: ig.name ?? ig.username ?? name,
        username: ig.username ?? null,
        avatarUrl: ig.profile_picture_url ?? null,
        token: pageToken,
      })
    } else {
      notes.push({ pageName: name, code: 'ig_not_linked' })
    }
  }
  if (!accounts.length) {
    throw new SocialConnectError('no_pages', 'No Facebook Page was shared')
  }
  return { metaUserId: me.data.id ?? '', accounts, notes }
}
