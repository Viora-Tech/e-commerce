'use server'

import 'server-only'

import { TEMPLATE_SUFFIX, type TemplateKey } from '@commerce/core'
import { headers } from 'next/headers'
import type { ReactNode } from 'react'
import { renderLaterBlocks } from './later-blocks'
import { LATER_TEMPLATES } from './later-blocks-find'

/** One group has at most this many tabs or slides to ask for. */
const MAX_BLOCKS = 40

/**
 * Blocks of a page drawn just before a shopper sees them (`later-blocks.tsx`). The page binds its
 * template; all of it comes back from the browser, so it is checked again. It shows only what the
 * page itself shows to this visitor.
 */
export async function loadLaterBlocksAction(
  template: TemplateKey,
  suffix: string,
  ids: string[],
): Promise<Record<string, ReactNode>> {
  const storeId = (await headers()).get('x-store-id')
  if (!storeId || !LATER_TEMPLATES.has(template)) return {}
  if (typeof suffix !== 'string' || !TEMPLATE_SUFFIX.test(suffix)) return {}
  if (!Array.isArray(ids) || ids.length > MAX_BLOCKS) return {}
  return renderLaterBlocks(
    storeId,
    template,
    suffix,
    ids.filter((id) => typeof id === 'string'),
  )
}
