'use client'

import { themeSettingsGroups } from '@commerce/core/theme-import'
import Link from '@/components/layout/link'
import { customizeContent } from '@/data/customize'
import { themeImportContent } from '@/data/theme-import'
import { useCopy } from '@/hooks/use-copy'
import { CHROME_FOCUS } from '@/lib/customize-chrome'
import { importedGroupSummary } from '@/lib/imported-theme-settings'
import { routes } from '@/lib/routes'
import type { LiquidEditorInfo } from '@/lib/use-liquid-theme'
import FoldedGroup from './folded-group'
import ImportedSettingsGroup from './imported-settings-group'
import PanelTitle from './panel-title'

type ImportedThemeSettingsProps = {
  themeId: string
  /** The theme's schemas and labels (`themes.import.editor`). */
  info: LiquidEditorInfo
  /** Saved values with unsaved edits over them, by setting id. */
  values: Record<string, unknown>
  onChange: (values: Record<string, unknown>) => void
}

/**
 * The Theme settings panel for a theme imported from Shopify, Shopify style: one row per group
 * of the theme's own `settings_schema.json` (Logo, Colors, Typography, Cart…) with what it is
 * set to now; a row opens its settings in place. Edits preview on the canvas and are kept by
 * the top bar's Save, with the page's other changes.
 */
export default function ImportedThemeSettings({
  themeId,
  info,
  values,
  onChange,
}: ImportedThemeSettingsProps) {
  // Hooks
  const { editor: copy } = useCopy(themeImportContent)
  const panels = useCopy(customizeContent.panels)

  // Render logic
  const groups = themeSettingsGroups(info.settingsSchema, info.schemaLocale)
  const summaryCopy = { empty: copy.summaryEmpty, schemes: copy.schemes }

  return (
    <>
      <PanelTitle title={panels.theme} />
      <div className="-mt-3 flex flex-col gap-4 px-4 pb-4">
        <p className="text-xs leading-[1.0625rem] text-muted-foreground">
          {groups.length ? copy.settingsIntro : copy.noSettings}
        </p>
        {groups.length ? (
          <div className="flex flex-col border-b border-border">
            {groups.map((g) => (
              <FoldedGroup
                key={g.key}
                title={g.name}
                summary={importedGroupSummary(g, values, info.schemaLocale, summaryCopy)}
              >
                <ImportedSettingsGroup
                  group={g}
                  values={values}
                  locale={info.schemaLocale}
                  colorSchemes={info.colorSchemes}
                  onChange={onChange}
                />
              </FoldedGroup>
            ))}
          </div>
        ) : null}
        <Link
          href={routes.onlineStore.themeImport(themeId)}
          className={`self-start text-xs leading-[1.0625rem] text-muted-foreground underline underline-offset-4 hover:text-foreground ${CHROME_FOCUS}`}
        >
          {copy.report}
        </Link>
      </div>
    </>
  )
}
