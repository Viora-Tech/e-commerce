'use client'

import { ChevronDown } from '@commerce/ui/icons'
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@commerce/ui/shadcn/collapsible'
import type { Field } from '@puckeditor/core'
import type { ReactNode } from 'react'
import { iconForField } from '@/lib/customize-field-icons'
import {
  type FieldLike,
  isColourChoiceField,
  isElementStyleField,
  isImageField,
  isLinkField,
  isResponsiveNumberField,
  isSectionSettingsField,
  isVideoField,
} from '@/lib/customize-field-shape'
import { boxOf } from '@/lib/customize-section-box'
import { LabelGroup } from '@/lib/label-group'
import ColourChoiceField from './colour-choice-field'
import FieldFrame from './field-frame'
import ImageField from './image-field'
import LinkPicker from './link-picker'
import ResponsiveNumberField from './responsive-number-field'
import SectionSettingsGroups from './section-settings-groups'
import StableAutoField from './stable-auto-field'
import VideoSettingField from './video-setting-field'

type CustomizeObjectFieldProps = {
  field: FieldLike
  value: unknown
  onChange: (value: unknown) => void
  name: string
  /**
   * Puck's own rendering of the object's sub-fields — unused. Puck only reads
   * a field-type override's *own* `field`/`value`/`onChange`, so this always
   * renders to nothing once every field type (including `object` itself) is
   * overridden the way `customize-editor.tsx` does: the sub-fields never get
   * their own store entry to read from. We render them ourselves below,
   * through Puck's public `AutoField`, the same way `customize-array-item.tsx`
   * already does for array items — with an explicit `value`/`onChange` per
   * sub-field, so no store lookup is needed. Kept in the props type only so
   * callers matching Puck's `fieldTypes.object` signature still type-check.
   */
  children?: ReactNode
}

/**
 * Puck's `object` field, by shape: an image (`{ url, alt }`) gets the media
 * picker, a button or link (`{ label, href }`) its two fields shown open,
 * a mobile/tablet/desktop number one compact row, the shared section
 * settings the grouped panel — and anything else a quiet collapsible group.
 */
export default function CustomizeObjectField({
  field,
  value,
  onChange,
  name,
}: CustomizeObjectFieldProps) {
  // Event handlers
  const handleSubChange = (key: string) => (subValue: unknown) =>
    onChange({ ...((value ?? {}) as Record<string, unknown>), [key]: subValue })

  // Helpers
  const subFieldsOf = (entries: [string, Field][]) => (
    <>
      {entries.map(([key, subField]) => (
        <StableAutoField
          key={key}
          field={subField}
          value={((value ?? {}) as Record<string, unknown>)[key]}
          onChange={handleSubChange(key)}
        />
      ))}
    </>
  )

  // Early returns
  const objectValue = (value ?? {}) as Record<string, unknown>
  const objectFields = (field.objectFields ?? {}) as Record<string, Field>
  const label = field.label ?? name
  if (isSectionSettingsField(field, name) || isElementStyleField(field, name)) {
    return <SectionSettingsGroups field={field} value={objectValue} onChange={onChange} />
  }
  if (isColourChoiceField(field)) {
    return (
      <ColourChoiceField
        label={label}
        field={field}
        value={objectValue}
        onChange={(next) => onChange(next)}
      />
    )
  }
  if (isVideoField(field)) {
    return (
      <VideoSettingField
        label={label}
        objectFields={objectFields}
        value={value}
        onChange={onChange}
      />
    )
  }
  if (isResponsiveNumberField(field)) {
    return (
      <ResponsiveNumberField
        label={label}
        field={field}
        value={objectValue}
        onChange={(key, next) => handleSubChange(key)(next)}
      />
    )
  }

  // Render logic
  const Icon = iconForField(field)

  // A Blocks theme block's colours or padding: its fields laid straight onto the panel, under
  // the section title the inspector draws (Shopify's Appearance and Padding), not folded away.
  // Its rows share one placement (a block's Background and Text): if one name goes above, all do.
  // A section's background colour is part of its Background control, not a row here.
  if ((field as { flat?: boolean }).flat) {
    const rows = Object.entries(objectFields).filter(([, f]) => boxOf(f) === null)
    return (
      <LabelGroup value={rows.map(([key, f]) => (f as { label?: string }).label ?? key)}>
        <div className="flex flex-col gap-3.5">{subFieldsOf(rows)}</div>
      </LabelGroup>
    )
  }

  // An image (`{ url, alt }`) gets the media picker: preview, alt text and
  // focal point replace the raw "Image URL" and "Alt text" sub-fields.
  if (isImageField(field)) {
    return (
      <FieldFrame label={label}>
        <ImageField
          value={value}
          onChange={onChange}
          tile={(field as { tile?: boolean }).tile}
          hideAlt={(field as { hideAlt?: boolean }).hideAlt}
        />
      </FieldFrame>
    )
  }

  // A button or link is two short fields (label + where it goes): shown open,
  // since hiding them behind a toggle only adds a click. Its `href` gets the
  // link picker here rather than through AutoField, so the picker can also
  // keep the object's optional `newTab` flag.
  if (isLinkField(field)) {
    const hrefField = objectFields.href as { label?: string } | undefined
    return (
      <FieldFrame label={label}>
        <div className="flex flex-col gap-3 rounded-lg border border-border p-2.5">
          {Object.entries(objectFields)
            .filter(([key]) => key !== 'href')
            .map(([key, subField]) => (
              <StableAutoField
                key={key}
                field={subField}
                value={objectValue[key]}
                onChange={handleSubChange(key)}
              />
            ))}
          <FieldFrame label={hrefField?.label ?? 'href'}>
            <LinkPicker
              value={objectValue.href as string | undefined}
              onChange={handleSubChange('href')}
              newTab={objectValue.newTab === true}
              onNewTab={(next) => {
                const { newTab: _drop, ...rest } = objectValue
                onChange(next ? { ...rest, newTab: true } : rest)
              }}
            />
          </FieldFrame>
        </div>
      </FieldFrame>
    )
  }

  return (
    <Collapsible className="rounded-lg border border-border">
      <CollapsibleTrigger className="group flex h-8 w-full items-center gap-2 rounded-lg px-2.5 text-left text-xs font-medium text-foreground/80 transition-colors duration-150 hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-ring/70 focus-visible:outline-none focus-visible:ring-inset motion-reduce:transition-none">
        <Icon aria-hidden weight="regular" className="size-3.5 shrink-0 text-muted-foreground" />
        <span className="flex-1 truncate">{label}</span>
        <ChevronDown
          aria-hidden
          className="size-3.5 text-muted-foreground transition-transform group-data-[panel-open]:rotate-180"
        />
      </CollapsibleTrigger>
      <CollapsibleContent>
        <div className="flex flex-col gap-4 border-t border-border p-2.5">
          {subFieldsOf(Object.entries(objectFields))}
        </div>
      </CollapsibleContent>
    </Collapsible>
  )
}
