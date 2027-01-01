'use client'

import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from '@commerce/ui/shadcn/accordion'
import type { ComponentType } from 'react'
import { customizeStoreSettingsContent } from '@/data/customize-store-settings'
import { useCopy } from '@/hooks/use-copy'
import StoreNameSetting from './store-name-setting'
import StorePasswordSetting from './store-password-setting'
import StoreSearchSetting from './store-search-setting'

const ITEMS: { key: 'name' | 'password' | 'search'; Body: ComponentType }[] = [
  { key: 'name', Body: StoreNameSetting },
  { key: 'password', Body: StorePasswordSetting },
  { key: 'search', Body: StoreSearchSetting },
]

/**
 * Store settings in the editor (Figma "Editor sidebars · Shopify copy", frame 80): "These apply
 * to every theme.", then Store name, Password page and Search engines, each opening in place on
 * a grey wash, one at a time. Each saves by itself, apart from the theme.
 */
export default function StoreSettingsAccordion() {
  // Hooks
  const copy = useCopy(customizeStoreSettingsContent)

  // Render logic
  return (
    <section className="flex flex-col border-b border-border">
      <div className="flex flex-col px-4 py-3">
        <h3 className="text-sm leading-5 font-semibold text-foreground">{copy.title}</h3>
        <p className="text-xs leading-4 text-muted-foreground">{copy.intro}</p>
      </div>
      <Accordion className="border-t border-border">
        {ITEMS.map(({ key, Body }) => (
          <AccordionItem key={key} value={key} className="data-open:bg-muted/40">
            <AccordionTrigger className="items-center px-4 text-caption font-medium hover:no-underline">
              {copy[key].title}
            </AccordionTrigger>
            <AccordionContent className="flex flex-col gap-3 px-4 pb-4">
              <Body />
            </AccordionContent>
          </AccordionItem>
        ))}
      </Accordion>
    </section>
  )
}
