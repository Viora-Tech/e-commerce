'use client'

import { CUSTOM_CSS_MAX } from '@commerce/blocks/section-settings'
import type { Field } from '@puckeditor/core'
import { customizeContent } from '@/data/customize'
import { useCopy } from '@/hooks/use-copy'
import {
  backgroundOf,
  backgroundPatch,
  perScreen,
  type SectionBox,
} from '@/lib/customize-section-box'
import { useSelectedBlock } from '@/lib/selected-block'
import AnimationField from './animation-field'
import BackgroundField from './background-field'
import CssCodeField from './css-code-field'
import FoldedGroup from './folded-group'
import SpacingField from './spacing-field'

type SectionBoxFieldProps = {
  box: SectionBox
}

/**
 * A Blocks theme section's background, padding or entrance animation, in the same controls the
 * older sections use (Figma "Editor sidebars · Shopify copy", frames 47 to 49). Each one covers
 * several props of the section, so an edit replaces them together: one undo step.
 */
export default function SectionBoxField({ box }: SectionBoxFieldProps) {
  // Hooks
  const groups = useCopy(customizeContent.inspector.groups)
  const css = useCopy(customizeContent.css)
  const { selected, components, patch } = useSelectedBlock()

  // Event handlers
  const handlePatch = (values: Record<string, unknown>) => {
    patch(values)
  }

  // Early returns
  if (!selected) return null

  // Render logic
  const props = selected.props as Record<string, unknown>
  const config = components[selected.type]
  const fields = (config?.fields ?? {}) as Record<string, Field & { max?: number }>

  if (box === 'css') {
    return (
      <FoldedGroup title={groups.customCss}>
        <CssCodeField
          key={String(props.id)}
          label={groups.customCss}
          value={typeof props.customCss === 'string' ? props.customCss : ''}
          onChange={(customCss) => handlePatch({ customCss })}
          max={CUSTOM_CSS_MAX}
          draftKey={String(props.id)}
          nested
          note={css.sectionNote}
        />
      </FoldedGroup>
    )
  }
  if (box === 'padding') {
    return (
      <SpacingField
        value={{
          paddingTop: perScreen(props.paddingTop),
          paddingBottom: perScreen(props.paddingBottom),
        }}
        max={fields.paddingTop?.max ?? 240}
        onChange={handlePatch}
      />
    )
  }

  if (box === 'animation') {
    const field = fields.entranceAnimation as { options?: { label: string; value: string }[] }
    return (
      <AnimationField
        options={field?.options ?? []}
        value={typeof props.entranceAnimation === 'string' ? props.entranceAnimation : 'none'}
        onChange={(next) => handlePatch({ entranceAnimation: next })}
      />
    )
  }

  const { colour, image } = backgroundOf(props)
  const overlay = props.overlay ?? (config?.defaultProps as { overlay?: number })?.overlay

  return (
    <BackgroundField
      key={String(props.id)}
      colour={colour}
      image={image}
      overlay={Number(overlay) || 0}
      maxOverlay={fields.overlay?.max ?? 90}
      themeColours={false}
      onPatch={(patch) => handlePatch(backgroundPatch(props, patch))}
    />
  )
}
