'use client'

import {
  applyLayout,
  type CartDrawerConfig,
  DRAWER_LAYOUTS,
  type DrawerLayout,
  defaultCartDrawerConfig,
  templateTiers,
} from '@commerce/core/cart-upsell'
import { Button } from '@commerce/ui/shadcn/button'
import { useState } from 'react'
import { toast } from 'sonner'
import PageHeader from '@/components/layout/page-header'
import { cartUpsellContent } from '@/data/cart-upsell'
import { useCopy } from '@/hooks/use-copy'
import { useLoad } from '@/hooks/use-load'
import { api } from '@/lib/api-client'
import { errorText } from '@/lib/api-errors'
import { useRouter } from '@/lib/navigation'
import EditorPreview from './editor-preview'
import LayoutCard from './layout-card'
import ModuleCard from './module-card'

const HOME = '/apps/cart-upsell'
const MODULES = ['rewards', 'upsells', 'discountCode', 'savings', 'trust', 'announcement'] as const
type Module = (typeof MODULES)[number]

/** The starting config: the default drawer with free shipping at ₹999 as its first reward. */
function startConfig(): CartDrawerConfig {
  const c = defaultCartDrawerConfig()
  return { ...c, rewards: { ...c.rewards, tiers: templateTiers('free_shipping') } }
}

/**
 * First run (Upcart's wizard): step 1 picks one of five layouts (colours, fonts and buttons come
 * from the store's theme, owner 29 Nov 2026), step 2 turns the drawer's parts on or off, with
 * the drawer preview, in the theme's colours, docked on the right the whole time. Finishing saves the
 * draft and opens the editor; nothing reaches shoppers until Publish.
 */
export default function CartUpsellSetupPage() {
  // Hooks
  const copy = useCopy(cartUpsellContent)
  const router = useRouter()
  const [step, setStep] = useState<1 | 2>(1)
  const [config, setConfig] = useState(startConfig)
  const [saving, setSaving] = useState(false)
  const products = useLoad(() => api.cartUpsell.previewProducts({ ids: [] }))

  // Event handlers
  const theme = useLoad(() => api.cartUpsell.themeLook())

  const handleLayout = (layout: DrawerLayout) => setConfig((c) => applyLayout(c, layout))

  const handleModule = (key: Module) =>
    setConfig((c) => ({
      ...c,
      sections: c.sections.map((s) => (s.key === key ? { ...s, enabled: !s.enabled } : s)),
    }))

  const handleFinish = async () => {
    setSaving(true)
    try {
      await api.cartUpsell.saveDraft({ config })
      router.push(`${HOME}/editor`)
    } catch (err) {
      toast.error(errorText(err, copy.editor.saveFailed))
      setSaving(false)
    }
  }

  // Render logic
  const on = (key: Module) => config.sections.some((s) => s.key === key && s.enabled)
  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title={copy.setup.title}
        back={{ label: copy.setup.back, href: HOME }}
        actions={
          <div className="flex items-center gap-2">
            <span className="text-caption text-muted-foreground">{copy.setup.step(step)}</span>
            {step === 2 ? (
              <Button variant="outline" onClick={() => setStep(1)}>
                {copy.setup.previous}
              </Button>
            ) : null}
            {step === 1 ? (
              <Button onClick={() => setStep(2)}>{copy.setup.next}</Button>
            ) : (
              <Button disabled={saving} onClick={handleFinish}>
                {saving ? copy.setup.saving : copy.setup.finish}
              </Button>
            )}
          </div>
        }
      />
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_26rem]">
        <section className="flex flex-col gap-4">
          <div>
            <h2 className="text-body-strong">
              {step === 1 ? copy.setup.lookTitle : copy.setup.modulesTitle}
            </h2>
            <p className="text-body text-muted-foreground">
              {step === 1 ? copy.setup.lookBody : copy.setup.modulesBody}
            </p>
          </div>
          {step === 1 ? (
            <div className="grid grid-cols-2 gap-3 md:grid-cols-3">
              {DRAWER_LAYOUTS.map((l) => (
                <LayoutCard
                  key={l}
                  large
                  layout={l}
                  name={copy.setup.layouts[l].title}
                  body={copy.setup.layouts[l].body}
                  selected={config.settings.layout === l}
                  onPick={() => handleLayout(l)}
                />
              ))}
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
              {MODULES.map((m) => (
                <ModuleCard
                  key={m}
                  module={m}
                  title={copy.setup.modules[m].title}
                  body={copy.setup.modules[m].body}
                  selected={on(m)}
                  onToggle={() => handleModule(m)}
                />
              ))}
            </div>
          )}
        </section>
        <aside className="lg:sticky lg:top-4 lg:self-start">
          <EditorPreview
            config={config}
            theme={theme.data ?? null}
            products={products.data ?? []}
            picked={[]}
            compact
          />
        </aside>
      </div>
    </div>
  )
}
