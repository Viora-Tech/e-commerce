'use client'

import type { CartDrawerConfig } from '@commerce/core/cart-upsell'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@commerce/ui/shadcn/tabs'
import { Textarea } from '@commerce/ui/shadcn/textarea'
import { cartUpsellEditorContent } from '@/data/cart-upsell-editor'
import { useCopy } from '@/hooks/use-copy'
import { looksLikeText } from './custom-css'
import type { ConfigPatch } from './editor-state'

type PanelCodeProps = {
  config: CartDrawerConfig
  onChange: (patch: ConfigPatch) => void
}

const TABS = ['css', 'html'] as const
const MAX_CODE = 10_000
const CODE = 'min-h-[18rem] font-mono text-caption'

/**
 * Upcart's Custom CSS and Custom HTML settings tabs. The CSS reaches the drawer only (scoped and
 * stripped of imports and url()); the HTML is cleaned to text, links, pictures and video
 * embeds. Both show in the preview as shoppers will see them.
 */
export default function PanelCode({ config, onChange }: PanelCodeProps) {
  // Hooks
  const { code: copy, notYet } = useCopy(cartUpsellEditorContent)

  // Event handlers
  const handle = (patch: Partial<CartDrawerConfig['custom']>) =>
    onChange((c) => ({ ...c, custom: { ...c.custom, ...patch } }))

  // Render logic
  return (
    <div className="flex flex-col gap-4">
      <Tabs defaultValue="css">
        <TabsList>
          {TABS.map((t) => (
            <TabsTrigger key={t} value={t}>
              {copy[t]}
            </TabsTrigger>
          ))}
        </TabsList>
        {TABS.map((t) => (
          <TabsContent key={t} value={t} className="flex flex-col gap-2 pt-3">
            <p className="text-caption text-muted-foreground">
              {t === 'css' ? copy.cssHelp : copy.htmlHelp}
            </p>
            <Textarea
              aria-label={copy[t]}
              spellCheck={false}
              maxLength={MAX_CODE}
              className={CODE}
              value={config.custom[t]}
              onChange={(e) => handle({ [t]: e.target.value })}
            />
            {t === 'css' && looksLikeText(config.custom.css) ? (
              <p role="alert" className="text-caption text-destructive">
                {copy.notCss}
              </p>
            ) : null}
          </TabsContent>
        ))}
      </Tabs>
      <div className="rounded-md border border-dashed border-line px-3 py-2">
        <p className="text-caption font-medium">{notYet.title}</p>
        <p className="text-caption text-muted-foreground">{notYet.body}</p>
      </div>
    </div>
  )
}
