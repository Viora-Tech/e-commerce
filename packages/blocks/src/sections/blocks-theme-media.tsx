import type { ComponentConfig } from '@puckeditor/core'
import BlocksIcon, { type IconSize } from '../components/blocks-theme/blocks-icon'
import BlocksImage, {
  type BlocksImageSource,
  type ImageFit,
  type ImageRatio,
} from '../components/blocks-theme/blocks-image'
import { blocksSectionsContent as sc } from '../data/blocks-theme-sections'
import {
  block,
  C,
  designId,
  f,
  inSection,
  isEditing,
  L,
  leafDefaults,
  leafLayout,
  S,
  segments,
  yesNo,
} from './blocks-theme-fields'
import { imageField } from './framed'

/**
 * SOURCE OF TRUTH KEYWORDS: Blocks theme Image block, Icon block
 * WHAT:  The Blocks theme's picture and icon blocks. Image: a picture from Files (alt text, an
 *        optional phone picture), a shape, cover or contain, theme corners, a link and a "main
 *        picture" switch that loads it first; the storefront adds AVIF/WebP widths from the media
 *        library (`attachImageMedia`). Icon: one glyph of the theme's Hugeicons set
 *        (`blocks-icon-set.ts`) in the text colour. Their props are shared API: other Blocks
 *        sections build on them, so change them only by adding.
 * WHERE: `./blocks-theme.tsx` merges these into `blocksThemeSections`.
 */

export const IMAGE_DEFAULTS = {
  image: { url: '', alt: '' },
  phoneImage: { url: '', alt: '' },
  ratio: 'auto',
  fit: 'cover',
  radius: 'theme',
  href: '',
  priority: false,
}

export function blocksMediaLeaves(): Record<string, ComponentConfig> {
  return {
    BlocksImage: block(
      'BlocksImage',
      {
        fields: {
          image: C(imageField(sc.fields.image)),
          phoneImage: C(imageField(sc.fields.phoneImage)),
          href: C({ type: 'text', label: sc.fields.link }),
          priority: C(yesNo(sc.fields.priority)),
          ratio: L(
            segments(sc.fields.ratio, [
              ['auto', sc.fields.auto],
              ['square', sc.fields.square],
              ['portrait', sc.fields.portrait],
              ['landscape', sc.fields.landscape],
              ['wide', sc.fields.wide],
              ['fill', sc.fields.fillBox],
              ['panel', sc.fields.panelBox],
            ]),
          ),
          fit: L(
            segments(sc.fields.fit, [
              ['cover', sc.fields.cover],
              ['contain', sc.fields.contain],
            ]),
          ),
          // Added later with no default, as Grey until pointed at.
          height: L({ type: 'number', label: sc.fields.setHeight, min: 0, max: 400 }),
          quiet: inSection(S.appearance, yesNo(sc.fields.quiet)),
          radius: inSection(
            S.appearance,
            segments(sc.fields.corners, [
              ['theme', sc.fields.themeCorners],
              ['none', sc.fields.squareCorners],
            ]),
          ),
          ...leafLayout(false),
        },
      },
      { ...IMAGE_DEFAULTS, ...leafDefaults(false), width: 'fill' },
      ({
        puck,
        id,
        image,
        phoneImage,
        ratio,
        fit,
        radius,
        href,
        priority,
        sizes,
        height,
        quiet,
      }) => (
        <BlocksImage
          blockId={designId(puck, id)}
          image={image as BlocksImageSource}
          phoneImage={phoneImage as BlocksImageSource}
          ratio={ratio as ImageRatio}
          fit={fit as ImageFit}
          radius={radius === 'none' ? 'none' : 'theme'}
          href={(href as string) || undefined}
          priority={priority === true}
          sizes={typeof sizes === 'string' && sizes ? sizes : undefined}
          height={typeof height === 'number' ? height : undefined}
          quiet={quiet === true}
          editing={isEditing(puck)}
        />
      ),
    ),
    BlocksIcon: block(
      'BlocksIcon',
      {
        fields: {
          icon: C({ type: 'text', label: sc.fields.icon, iconPicker: true }),
          label: C({ type: 'text', label: sc.fields.iconLabel }),
          size: L(
            segments(sc.fields.iconSize, [
              ['tiny', f.tiny],
              ['xsmall', f.xsmall],
              ['small', sc.fields.small],
              ['medium', sc.fields.medium],
              ['large', sc.fields.large],
            ]),
          ),
          // Added later with no default: an icon saved before them draws the same.
          plate: L(yesNo(sc.fields.iconPlate)),
          dot: L(yesNo(sc.fields.iconDot)),
          disc: L(yesNo(f.iconDisc)),
          tile: L(yesNo(f.iconTile)),
          square: L(yesNo(f.iconSquare)),
          accent: inSection(S.appearance, yesNo(f.iconAccent)),
          muted: inSection(S.appearance, yesNo(f.iconMuted)),
          ...leafLayout(false),
        },
      },
      { icon: 'truck', label: '', size: 'medium', ...leafDefaults(false) },
      ({ puck, id, icon, label, size, plate, dot, disc, tile, square, accent, muted }) => (
        <BlocksIcon
          blockId={designId(puck, id)}
          icon={icon as string}
          label={label as string}
          size={size as IconSize}
          plate={plate === true}
          dot={dot === true}
          disc={disc === true}
          tile={tile === true}
          square={square === true}
          accent={accent === true}
          muted={muted === true}
        />
      ),
    ),
  }
}
