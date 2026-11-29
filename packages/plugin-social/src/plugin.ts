import { definePlugin } from '@commerce/plugins'
import { onProductPublished, writeAutoCaption } from './auto-post'
import { SOCIAL_ID, SOCIAL_JOBS } from './ids'
import { preparePostImages } from './image'
import { markTargetFailed, publishTarget } from './publish'
import { socialSetupState } from './settings'

/**
 * Social posting: connect a Facebook Page and its Instagram professional account (Facebook
 * Login for Business on the platform's Meta app), then post products there now or on a
 * schedule. Built in-house: Postiz is AGPL (ideas only) and Mixpost Lite is PHP (ideas only);
 * see docs/open-source-radar.md. New products can be posted automatically (`product.published`)
 * and a weekly routine posts in-stock products (worker sweep), with AI captions under the
 * product writer's allowance.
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
        resource: 'collections',
        level: 'read',
        why: 'The weekly routine can post from a chosen collection; captions name the collection',
      },
      {
        resource: 'store-settings',
        level: 'read',
        why: 'Store name, time zone and storefront address for captions, post times and links',
      },
    ],
    shares: [
      {
        when: 'Each post',
        what: 'Product picture or video, caption and product link, sent to the networks you pick',
      },
      {
        when: 'When captions are written with AI',
        what: 'Product title, description, price (if you include it) and first picture, sent to the AI model',
      },
    ],
    summary: 'posts products',
  },
  provides: {},
  hooks: {
    'product.published': (ctx, payload) => onProductPublished(ctx, payload),
  },
  jobs: {
    [SOCIAL_JOBS.caption]: async (ctx, data) => {
      const postId = (data as { postId?: unknown } | null)?.postId
      if (typeof postId === 'string') await writeAutoCaption(ctx, postId)
    },
    [SOCIAL_JOBS.publish]: (ctx, data) => publishTarget(ctx, data),
    [SOCIAL_JOBS.prepareImage]: async (ctx, data) => {
      const postId = (data as { postId?: unknown } | null)?.postId
      if (typeof postId === 'string') await preparePostImages(ctx, postId)
    },
  },
  jobFailed: { [SOCIAL_JOBS.publish]: markTargetFailed },
  // SS - Social Media Auto Post AI's layout (29 Nov 2026), with Predis's week calendar and
  // SocialPilot's composer and queue. Welcome is the first-run flow (no tab).
  admin: {
    icon: 'Share',
    pages: [
      { path: '', title: 'Home', navLabel: 'Home', icon: 'BarChart3' },
      { path: 'calendar', title: 'Calendar', navLabel: 'Calendar', icon: 'Calendar' },
      { path: 'posts', title: 'Posts', navLabel: 'Posts', icon: 'FileText' },
      { path: 'posts/new', title: 'Create post' },
      { path: 'posts/[id]', title: 'Edit post' },
      { path: 'automations', title: 'Automations', navLabel: 'Automations', icon: 'Workflow' },
      { path: 'accounts', title: 'Accounts', navLabel: 'Accounts', icon: 'Users' },
      { path: 'settings', title: 'Settings', navLabel: 'Settings', icon: 'Settings' },
      { path: 'welcome', title: 'Get started' },
    ],
  },
  setupState: socialSetupState,
  // tested: true only after the owner runs connect → auto-post → scheduled post on live.
})
