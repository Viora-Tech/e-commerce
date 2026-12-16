import type { ComponentConfig } from '@puckeditor/core'
import type { BlocksBrand } from '../components/blocks-theme/blocks-logo'
import type { BlocksBrandLoader, BlocksMenuLoader, BlocksPoliciesLoader } from './blocks-theme'
import { blocksMenuLeaves } from './blocks-theme-menu'
import { blocksSignupLeaves } from './blocks-theme-signup'

/**
 * SOURCE OF TRUTH KEYWORDS: Menu block, Logo block, Email signup, Copyright, Payment icons
 * WHAT:  The small blocks the pieces around every page are made of (header, footer, announcement
 *        bar, newsletter): Menu and Logo (`./blocks-theme-menu.tsx`), social profiles, signup,
 *        copyright and payment marks (`./blocks-theme-signup.tsx`).
 * WHERE: `./blocks-theme.tsx` merges these into `blocksThemeSections`.
 */

export type ChromeOptions = {
  loadMenu?: BlocksMenuLoader | undefined
  loadBrand?: BlocksBrandLoader | undefined
  loadPolicies?: BlocksPoliciesLoader | undefined
}

/** The `resolveData` that hands a block the store's name and logo. */
export type WithBrand = (data: { props: Record<string, unknown> }) => Promise<{
  props: Record<string, unknown>
  readOnly: { resolved: true }
}>

/** The store's name and logo once per render (Logo and Copyright share it). */
const brandOf = (load: BlocksBrandLoader | undefined) => {
  let pending: Promise<BlocksBrand | null> | null = null
  return async () => {
    pending ??= load ? load().catch(() => null) : Promise.resolve(null)
    return pending
  }
}

export function blocksChromeLeaves(options: ChromeOptions): Record<string, ComponentConfig> {
  const brand = brandOf(options.loadBrand)
  const withBrand: WithBrand = async ({ props }) => ({
    props: { ...props, resolved: await brand() },
    readOnly: { resolved: true },
  })
  return { ...blocksMenuLeaves(options, withBrand), ...blocksSignupLeaves(withBrand) }
}
