'use client'

import { Pencil } from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import { Field, FieldDescription, FieldGroup, FieldLabel } from '@commerce/ui/shadcn/field'
import { Input } from '@commerce/ui/shadcn/input'
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
  InputGroupText,
} from '@commerce/ui/shadcn/input-group'
import { Textarea } from '@commerce/ui/shadcn/textarea'
import { useState } from 'react'
import MarketsSection from '@/components/markets/markets-section'
import { onlineStoreContent } from '@/data/online-store'
import { useCopy } from '@/hooks/use-copy'

type SeoPatch = { handle?: string; seoTitle?: string; seoDescription?: string }

type PageSeoCardProps = {
  handle: string
  seoTitle: string
  seoDescription: string
  /** The page's own title and text, which search engines fall back to. */
  title: string
  excerpt: string
  /** "Waimers": the first line of the listing, as Google shows the site name. */
  storeName: string
  storefrontOrigin: string
  onChange: (patch: SeoPatch) => void
}

const TITLE_MAX = 70
const DESCRIPTION_MAX = 320

/**
 * Shopify's "Search engine listing": the heading with a pencil above the box, the Google-style
 * preview (store name, address, title, description) and, after the pencil, the page title, meta
 * description and URL handle fields under it. A page with no title yet shows Shopify's hint.
 */
export default function PageSeoCard({
  handle,
  seoTitle,
  seoDescription,
  title,
  excerpt,
  storeName,
  storefrontOrigin,
  onChange,
}: PageSeoCardProps) {
  // Hooks
  const {
    form: { seo: copy },
  } = useCopy(onlineStoreContent)
  const [editing, setEditing] = useState(false)

  // Render logic
  const shownTitle = seoTitle || title
  const shownDescription = seoDescription || excerpt
  const path = handle === 'home' ? '' : ` › pages › ${handle}`
  const address = handle === 'home' ? storefrontOrigin : `${storefrontOrigin}/pages/${handle}`

  return (
    <MarketsSection
      title={copy.heading}
      action={
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={copy.edit}
          title={copy.edit}
          aria-expanded={editing}
          onClick={() => setEditing((v) => !v)}
        >
          <Pencil aria-hidden="true" />
        </Button>
      }
    >
      {shownTitle ? (
        <div className="flex flex-col gap-0.5 p-4">
          <span className="text-body text-ink-strong">{storeName}</span>
          <span className="truncate text-caption text-muted-foreground">
            {storefrontOrigin}
            {path}
          </span>
          <span className="truncate text-[1.25rem] leading-snug text-link">{shownTitle}</span>
          {shownDescription ? (
            <span className="line-clamp-2 text-body text-muted-foreground">{shownDescription}</span>
          ) : null}
        </div>
      ) : (
        <p className="p-4 text-body text-muted-foreground">{copy.empty}</p>
      )}
      {editing ? (
        <FieldGroup className="border-t border-border p-4">
          <Field>
            <FieldLabel htmlFor="page-seo-title">{copy.seoTitle}</FieldLabel>
            <Input
              id="page-seo-title"
              maxLength={TITLE_MAX}
              placeholder={title}
              value={seoTitle}
              onChange={(e) => onChange({ seoTitle: e.target.value })}
            />
            <FieldDescription>{copy.count(seoTitle.length, TITLE_MAX)}</FieldDescription>
          </Field>
          <Field>
            <FieldLabel htmlFor="page-seo-description">{copy.seoDescription}</FieldLabel>
            <Textarea
              id="page-seo-description"
              rows={3}
              maxLength={DESCRIPTION_MAX}
              value={seoDescription}
              onChange={(e) => onChange({ seoDescription: e.target.value })}
            />
            <FieldDescription>
              {copy.count(seoDescription.length, DESCRIPTION_MAX)}
            </FieldDescription>
          </Field>
          <Field>
            <FieldLabel htmlFor="page-handle">{copy.handle}</FieldLabel>
            <InputGroup>
              <InputGroupAddon>
                <InputGroupText>pages/</InputGroupText>
              </InputGroupAddon>
              <InputGroupInput
                id="page-handle"
                value={handle}
                onChange={(e) =>
                  onChange({ handle: e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, '-') })
                }
              />
            </InputGroup>
            <FieldDescription className="break-all">{address}</FieldDescription>
          </Field>
        </FieldGroup>
      ) : null}
    </MarketsSection>
  )
}
