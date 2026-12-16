import BlocksSectionFrame, {
  type BlocksSectionFrameProps,
} from '../components/blocks-theme/blocks-section-frame'
import { blocksArticleContent as ac } from '../data/blocks-theme-article'
import { articleBlock } from './blocks-theme-article'
import { SECTION_GROUP_DEFAULTS, sectionGroupShape } from './blocks-theme-fields'
import { type Configs, nodeOf } from './blocks-theme-page'

/**
 * SOURCE OF TRUTH KEYWORDS: Blocks theme 404 page, Not found
 * WHAT:  The Blocks theme's 404 page (Figma "Editor sidebars · Shopify copy", frame 85): a
 *        centred Heading, Text, Button and Search box, all ordinary blocks, so every word is the
 *        merchant's. It needs nothing from the page, unlike the other main sections.
 * WHERE: `../puck-config.tsx` registers it.
 */
export function blocksNotFoundSection(leaves: Configs): Configs {
  const node = nodeOf(leaves)
  return {
    BlocksMainNotFound: articleBlock(
      'BlocksMainNotFound',
      'BlocksMainSearch',
      { ...sectionGroupShape({ animation: false }), padding: false },
      {
        ...SECTION_GROUP_DEFAULTS,
        align: 'center',
        gap: 20,
        paddingTop: 80,
        paddingBottom: 80,
        content: [
          node('BlocksHeading', {
            text: ac.defaults.notFoundHeading,
            size: 'h1',
            alignment: 'center',
          }),
          node('BlocksText', { body: ac.defaults.notFoundText, alignment: 'center' }),
          node('BlocksButton', { label: ac.defaults.notFoundButton, href: '/collections/all' }),
          node('BlocksSearchBox', { width: 'fit' }),
        ],
      },
      (p) => (
        <BlocksSectionFrame
          {...(p as unknown as BlocksSectionFrameProps)}
          as="section"
          slot="blocks-main-not-found"
        />
      ),
      {},
      true,
    ),
  }
}
