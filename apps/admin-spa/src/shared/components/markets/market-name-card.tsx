'use client'

import { CirclePlus, Pencil } from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import { Field, FieldError, FieldLabel } from '@commerce/ui/shadcn/field'
import { Input } from '@commerce/ui/shadcn/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@commerce/ui/shadcn/select'
import DataCard from '@/components/layout/data-card'
import { marketsContent } from '@/data/markets'
import { useCopy } from '@/hooks/use-copy'
import MarketIncludes from './market-includes'

type MarketNameCardProps = {
  name: string
  onNameChange: (name: string) => void
  nameError?: string | undefined
  /** Active (true) or Draft. */
  enabled: boolean
  onEnabledChange: (enabled: boolean) => void
  /** The primary market is always active; a member without rights changes nothing. */
  statusLocked: boolean
  readOnly: boolean
  countries: string[]
  /** Opens Market conditions; undefined: the countries cannot change (the primary market). */
  onEditCountries?: (() => void) | undefined
  countriesError?: string | undefined
}

/**
 * Shopify's first card on a market page: Name with the Active / Draft select beside it, then the
 * Includes row: the countries with their flags and a pencil, or "Add condition" while empty.
 */
export default function MarketNameCard({
  name,
  onNameChange,
  nameError,
  enabled,
  onEnabledChange,
  statusLocked,
  readOnly,
  countries,
  onEditCountries,
  countriesError,
}: MarketNameCardProps) {
  // Hooks
  const copy = useCopy(marketsContent)

  // Render logic
  const p = copy.page
  const canEdit = Boolean(onEditCountries) && !readOnly

  return (
    <DataCard bodyClassName="flex flex-col gap-3">
      <Field data-invalid={nameError ? true : undefined}>
        <FieldLabel htmlFor="market-name-field">{p.name}</FieldLabel>
        <div className="flex gap-2">
          <Input
            id="market-name-field"
            className="min-w-0 flex-1"
            value={name}
            maxLength={80}
            readOnly={readOnly}
            placeholder={copy.dialog.namePlaceholder}
            aria-invalid={nameError ? true : undefined}
            onChange={(e) => onNameChange(e.target.value)}
          />
          <Select
            value={enabled ? 'active' : 'draft'}
            disabled={readOnly || statusLocked}
            onValueChange={(v) => v !== null && onEnabledChange(v === 'active')}
          >
            <SelectTrigger aria-label={p.status} className="w-28">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="active">{copy.list.active}</SelectItem>
              <SelectItem value="draft">{copy.list.draft}</SelectItem>
            </SelectContent>
          </Select>
        </div>
        {nameError ? <FieldError>{nameError}</FieldError> : null}
      </Field>
      <div className="flex flex-col gap-1.5">
        <div className="flex min-h-11 flex-col gap-2 rounded-lg border border-border px-3 py-2 sm:flex-row sm:items-center">
          <span className="w-48 shrink-0 text-body font-medium text-ink-strong">{p.includes}</span>
          {countries.length === 0 ? (
            canEdit ? (
              <Button variant="ghost" size="sm" className="self-start" onClick={onEditCountries}>
                <CirclePlus aria-hidden="true" />
                {p.addCondition}
              </Button>
            ) : null
          ) : (
            <div className="flex min-w-0 flex-1 items-center gap-2">
              <MarketIncludes countries={countries} max={6} variant="chip" />
              {canEdit ? (
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label={p.editIncludes}
                  onClick={onEditCountries}
                >
                  <Pencil aria-hidden="true" />
                </Button>
              ) : null}
            </div>
          )}
        </div>
        {countriesError ? (
          <span className="text-caption text-destructive">{countriesError}</span>
        ) : null}
      </div>
    </DataCard>
  )
}
