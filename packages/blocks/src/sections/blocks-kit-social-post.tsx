import type { ComponentConfig } from '@puckeditor/core'
import KitSocialPost, { type KitSocialPostProps } from '../components/blocks-kit/kit-social-post'
import { blocksThemeContent } from '../data/blocks-theme'
import { C, image, kf, kitBlock, L, text, yesNo } from './blocks-kit-fields'

const networks = Object.entries(blocksThemeContent.socialNames).map(([value, label]) => ({
  label,
  value,
}))

/** Social post: a still, its caption and network, linked to the post. */
export function blocksKitSocialPost() {
  return {
    KitSocialPost: kitBlock(
      'KitSocialPost',
      {
        image: C(image(kf.picture)),
        caption: C(text(kf.socialCaption)),
        link: C(text(kf.socialLink)),
        network: C({ type: 'select', label: kf.socialNetwork, options: networks }),
        // Added later with no default: a post saved before it draws the same.
        lift: L(yesNo(kf.socialLift)),
      },
      { image: { url: '', alt: '' }, caption: '', link: '', network: 'instagram' },
      (p) => <KitSocialPost {...(p as unknown as KitSocialPostProps)} />,
    ),
  } satisfies Record<string, ComponentConfig>
}
