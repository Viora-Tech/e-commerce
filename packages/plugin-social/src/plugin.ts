import { definePlugin } from '@commerce/plugins'
import { SOCIAL_ID, SOCIAL_JOBS } from './ids'
import { preparePostImages } from './image'
import { markTargetFailed, publishTarget } from './publish'
import { socialSetupState } from './settings'

/**
 * Social posting: connect a Facebook Page and its Instagram professional account (Facebook
 * Login for Business on the platform's Meta app), then post products there now or on a
 * schedule. Built in-house: Postiz is AGPL (ideas only) and Mixpost Lite is PHP (ideas only);
 * see docs/open-source-radar.md. Admin pages, AI captions, the new-product hook and the
 * routine come in later branches (plan, build order steps 5 and 6).
 */
export const socialPlugin = definePlugin({
  id: SOCIAL_ID,
  name: 'Social posting',
  version: '0.1.0',
  kind: 'builtin',
  category: 'marketing',
  description: 'Post your products to Instagram and Facebook, now or on a schedule.',
  access: {
    resources: [
      {
        resource: 'products',
        level: 'read',
        why: 'Title, pictures and link for each post; skips archived products',
      },
      { resource: 'inventory', level: 'read', why: 'Skips sold-out products' },
      {
        resource: 'files',
        level: 'read-write',
        why: 'Makes a JPEG copy of the product picture for Instagram',
      },
      {
        resource: 'store-settings',
        level: 'read',
        why: 'Your storefront address for product links',
      },
    ],
    shares: [
      {
        when: 'Each post',
        what: 'Product picture, caption and product link, sent to Instagram / Facebook',
      },
    ],
    summary: 'posts products',
  },
  provides: {},
  jobs: {
    [SOCIAL_JOBS.publish]: (ctx, data) => publishTarget(ctx, data),
    [SOCIAL_JOBS.prepareImage]: async (ctx, data) => {
      const postId = (data as { postId?: unknown } | null)?.postId
      if (typeof postId === 'string') await preparePostImages(ctx, postId)
    },
  },
  jobFailed: { [SOCIAL_JOBS.publish]: markTargetFailed },
  // No pages yet: they wait for the SS app screens (plan, build order step 6).
  admin: { icon: 'Share', pages: [] },
  setupState: socialSetupState,
  // tested: true only after the owner runs connect → auto-post → scheduled post on live.
})
