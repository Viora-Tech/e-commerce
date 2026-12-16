'use client'

import type { Field } from '@puckeditor/core'
import { customizeContent } from '@/data/customize'
import { useCopy } from '@/hooks/use-copy'
import type { FieldLike } from '@/lib/customize-field-shape'
import FoldedGroup from './folded-group'
import SettingsGroupBody from './settings-group-body'

type SectionSettingsGroupsProps = {
  field: FieldLike
  value: Record<string, unknown>
  onChange: (value: unknown) => void
}

type GroupField = { label?: string; objectFields?: Record<string, Field> }

/** A part of the panel: a plain header with its groups, or one folded row. */
type Part =
  | { kind: 'header'; key: string; title: string; groups: string[] }
  | { kind: 'folded'; key: string; title: string; group: string; only?: string[] | undefined }

/** Groups that stay folded: the A/B test, which most sections never use. */
const FOLDED = new Set(['experiment'])

/** Rows of their own: the screens are the panel's last row (`show-on-field.tsx`, frame 87). */
const OWN_ROWS = ['showOnMobile', 'showOnDesktop', 'customCss']

const HEADER = 'text-caption leading-[1.1875rem] font-semibold text-foreground'

/**
 * The settings every section shares (and a custom block's Size / Typography / Colour / Corners),
 * under the section's own fields, as Shopify splits them (Figma "Editor sidebars · Shopify copy",
 * frame 8): plain headers with a hairline above, Layout, then "Colour and spacing" (the colour
 * scheme and style, then the padding), then the entrance animation
 * and the anchor. Only Custom CSS, and the A/B test, stay folded rows at the end. Display only: every
 * setting saves in its own group as before.
 */
export default function SectionSettingsGroups({
  field,
  value,
  onChange,
}: SectionSettingsGroupsProps) {
  // Hooks
  const copy = useCopy(customizeContent.inspector.groups)

  // Helpers
  const handleChange = (group: string, key: string, next: unknown) => {
    const current = (value[group] ?? {}) as Record<string, unknown>
    onChange({ ...value, [group]: { ...current, [key]: next } })
  }
  const handlePatch = (group: string, patch: Record<string, unknown>) => {
    const current = (value[group] ?? {}) as Record<string, unknown>
    onChange({ ...value, [group]: { ...current, ...patch } })
  }
  const body = (group: string, fields: Record<string, Field>) => (
    <SettingsGroupBody
      key={group}
      group={group}
      fields={fields}
      value={(value[group] ?? {}) as Record<string, unknown>}
      onChange={(subKey, next) => handleChange(group, subKey, next)}
      onPatch={(patch) => handlePatch(group, patch)}
    />
  )

  const fieldsOf = (group: string, only?: string[], skip?: string[]) =>
    Object.fromEntries(
      Object.entries(
        ((field.objectFields ?? {}) as Record<string, GroupField>)[group]?.objectFields ?? {},
      ).filter(([k]) => (!only || only.includes(k)) && !skip?.includes(k)),
    )

  // Render logic
  const all = (field.objectFields ?? {}) as Record<string, GroupField>
  const keys = Object.keys(all)
  const merged = 'style' in all && 'spacing' in all
  const css = Boolean(all.advanced?.objectFields && 'customCss' in all.advanced.objectFields)
  const parts: Part[] = []
  for (const key of keys) {
    if (FOLDED.has(key)) continue
    if (merged && key === 'style') continue
    if (key === 'visibility') continue
    if (key === 'advanced' && Object.keys(fieldsOf(key, undefined, OWN_ROWS)).length === 0) continue
    const title =
      key === 'layout'
        ? copy.layout
        : key === 'spacing'
          ? merged
            ? copy.colourSpacing
            : copy.spacing
          : key === 'advanced'
            ? copy.animationAnchor
            : (all[key]?.label ?? key)
    parts.push({
      kind: 'header',
      key,
      title,
      groups: merged && key === 'spacing' ? ['style', 'spacing'] : [key],
    })
  }
  if (css)
    parts.push({
      kind: 'folded',
      key: 'css',
      title: copy.customCss,
      group: 'advanced',
      only: ['customCss'],
    })
  for (const key of keys) {
    if (FOLDED.has(key))
      parts.push({ kind: 'folded', key, title: all[key]?.label ?? key, group: key })
  }
  return (
    <>
      {parts.map((part) =>
        part.kind === 'header' ? (
          <section key={part.key} className="flex flex-col gap-3 border-t border-border pt-4">
            <h3 className={HEADER}>{part.title}</h3>
            {part.groups.map((g) =>
              body(g, fieldsOf(g, undefined, g === 'advanced' ? OWN_ROWS : undefined)),
            )}
          </section>
        ) : (
          <FoldedGroup key={part.key} title={part.title}>
            {body(part.group, fieldsOf(part.group, part.only))}
          </FoldedGroup>
        ),
      )}
    </>
  )
}
