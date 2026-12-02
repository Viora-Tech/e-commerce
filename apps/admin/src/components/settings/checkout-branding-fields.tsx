'use client'

import {
  CHECKOUT_CORNERS,
  CHECKOUT_FONT_IDS,
  type CheckoutBranding,
} from '@commerce/core/checkout-settings'
import { THEME_FONTS } from '@commerce/core/theme'
import { cn } from '@commerce/ui/lib/utils'
import { FieldGroup } from '@commerce/ui/shadcn/field'
import { ToggleGroup, ToggleGroupItem } from '@commerce/ui/shadcn/toggle-group'
import SwitchRow from '@/components/fields/switch-row'
import CheckoutImageField from '@/components/settings/checkout-image-field'
import ChoiceField from '@/components/themes/choice-field'
import ColourField from '@/components/themes/colour-field'
import { checkoutBrandingContent } from '@/data/checkout-settings'
import { useCopy } from '@/hooks/use-copy'
import SettingsCard from './settings-card'

type CheckoutBrandingFieldsProps = {
  branding: CheckoutBranding
  orderNotes: boolean
  onBranding: (patch: Partial<CheckoutBranding>) => void
  /** Leave out where only the branding changes, as in a rollout. */
  onOrderNotes?: ((on: boolean) => void) | undefined
  /** In the checkout editor's side panel: fonts two to a row. */
  narrow?: boolean
}

/**
 * The checkout's branding choices (logo, colours, one font, corners, the summary's background,
 * what to show), shared by the checkout editor's Settings panel and a rollout's branding change.
 * Each card has an id (`checkout-look`, `checkout-summary`, `gstin`) the editor's sections jump to.
 */
export default function CheckoutBrandingFields({
  branding,
  orderNotes,
  onBranding,
  onOrderNotes,
  narrow = false,
}: CheckoutBrandingFieldsProps) {
  // Hooks
  const copy = useCopy(checkoutBrandingContent)

  // Render logic
  const summary = branding.summary
  const fonts = CHECKOUT_FONT_IDS.map((id) => ({ value: id, label: THEME_FONTS[id].label }))
  const corners = CHECKOUT_CORNERS.map((c) => ({ value: c, label: copy.look.cornerChoices[c] }))
  const kinds = (['solid', 'image'] as const).map((k) => ({
    value: k,
    label: copy.summary.kindChoices[k],
  }))

  return (
    <div className="flex min-w-0 flex-col gap-4">
      <SettingsCard
        id="checkout-look"
        title={copy.look.heading}
        description={copy.look.description}
      >
        <FieldGroup>
          <CheckoutImageField
            label={copy.look.logo}
            hint={copy.look.logoHint}
            value={branding.logo}
            pickLabel={copy.look.pickLogo}
            removeLabel={copy.look.remove}
            dialogTitle={copy.look.logoDialog}
            empty={copy.look.noImages}
            fit="contain"
            onChange={(logo) => onBranding({ logo })}
          />
          <div className="flex flex-col gap-1">
            <ColourField
              label={copy.look.accent}
              value={branding.accent}
              onChange={(accent) => onBranding({ accent })}
            />
            <p className="text-caption text-muted-foreground">{copy.look.accentHint}</p>
          </div>
          <div className="flex flex-col gap-1">
            <ColourField
              label={copy.look.button}
              value={branding.button}
              onChange={(button) => onBranding({ button })}
            />
            <p className="text-caption text-muted-foreground">{copy.look.buttonHint}</p>
          </div>
          <div className="flex flex-col gap-1.5">
            <span className="text-body text-foreground">{copy.look.font}</span>
            <ToggleGroup
              value={[branding.font]}
              onValueChange={(values: unknown[]) => {
                const next = fonts.find((f) => f.value === values[0])
                if (next) onBranding({ font: next.value })
              }}
              variant="outline"
              size="sm"
              aria-label={copy.look.font}
              className={cn('grid w-full grid-cols-2', !narrow && 'sm:grid-cols-3')}
            >
              {fonts.map((f) => (
                <ToggleGroupItem
                  key={f.value}
                  value={f.value}
                  style={{ fontFamily: `"${f.label}", sans-serif` }}
                >
                  {f.label}
                </ToggleGroupItem>
              ))}
            </ToggleGroup>
          </div>
          <ChoiceField
            label={copy.look.corners}
            value={branding.corners}
            options={corners}
            onChange={(c) => onBranding({ corners: c })}
          />
        </FieldGroup>
      </SettingsCard>

      <SettingsCard
        id="checkout-summary"
        title={copy.summary.heading}
        description={copy.summary.description}
      >
        <FieldGroup>
          <ChoiceField
            label={copy.summary.kind}
            value={summary.kind}
            options={kinds}
            onChange={(kind) => onBranding({ summary: { ...summary, kind } })}
          />
          <ColourField
            label={copy.summary.colour}
            value={summary.colour}
            onChange={(colour) => onBranding({ summary: { ...summary, colour } })}
          />
          {summary.kind === 'image' ? (
            <CheckoutImageField
              label={copy.summary.kindChoices.image}
              hint={copy.summary.imageHint}
              value={summary.image}
              pickLabel={copy.summary.pickImage}
              removeLabel={copy.look.remove}
              dialogTitle={copy.summary.imageDialog}
              empty={copy.look.noImages}
              fit="cover"
              onChange={(image) => onBranding({ summary: { ...summary, image } })}
            />
          ) : null}
        </FieldGroup>
      </SettingsCard>

      <SettingsCard id="gstin" title={copy.shown.heading}>
        <FieldGroup>
          {onOrderNotes ? (
            <SwitchRow
              id="checkout-notes"
              label={copy.shown.notes}
              description={copy.shown.notesHint}
              checked={orderNotes}
              onChange={onOrderNotes}
              weight="semibold"
              divided
            />
          ) : null}
          <SwitchRow
            id="checkout-trust"
            label={copy.shown.trust}
            description={copy.shown.trustHint}
            checked={branding.trustBadges}
            onChange={(trustBadges) => onBranding({ trustBadges })}
            weight="semibold"
            divided
          />
        </FieldGroup>
      </SettingsCard>
    </div>
  )
}
