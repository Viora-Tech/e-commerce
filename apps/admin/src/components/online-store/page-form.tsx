'use client'

import { slugify } from '@commerce/core/catalog'
import { isRichTextEmpty, type RichTextValue, richTextToPlainText } from '@commerce/richtext'
import { FileText } from '@commerce/ui/icons'
import { Alert, AlertDescription } from '@commerce/ui/shadcn/alert'
import { Button } from '@commerce/ui/shadcn/button'
import { Card } from '@commerce/ui/shadcn/card'
import { Field, FieldGroup, FieldLabel } from '@commerce/ui/shadcn/field'
import { Input } from '@commerce/ui/shadcn/input'
import { useState } from 'react'
import { toast } from 'sonner'
import RichTextField from '@/components/fields/rich-text-field'
import Link from '@/components/layout/link'
import PageBody from '@/components/layout/page-body'
import SaveBar from '@/components/layout/save-bar'
import MarketsDetailColumns from '@/components/markets/markets-detail-columns'
import MarketsTopBar from '@/components/markets/markets-top-bar'
import MetafieldsCard from '@/components/metaobjects/metafields-card'
import { onlineStoreContent } from '@/data/online-store'
import { useCopy } from '@/hooks/use-copy'
import { api } from '@/lib/api-client'
import { errorText } from '@/lib/api-errors'
import { useRouter } from '@/lib/navigation'
import { routes } from '@/lib/routes'
import PageFormBar from './page-form-bar'
import PageSeoCard from './page-seo-card'
import PageTemplateCard from './page-template-card'
import PageVisibilityCard from './page-visibility-card'

type PageRow = NonNullable<Awaited<ReturnType<typeof api.pages.get>>>

type PageFormProps = {
  /** The saved page; null on Add page (Save creates it). */
  page: PageRow | null
  /** Page alternates on the live theme, for the template select. */
  suffixes: string[]
  /** Customize on this page's template (a saved page only). */
  contentHref?: string | undefined
  storefrontOrigin: string
  /** The store's name, the first line of the search listing preview. */
  storeName: string
  /** The pages above and below this one in the list, for the bar's arrows. */
  neighbours?: { previous: string | null; next: string | null }
  /** Opened from an SEO issue: Back returns to SEO (audit #176). */
  fromSeo?: boolean
}

type FormState = {
  title: string
  handle: string
  body: RichTextValue | null
  seoTitle: string
  seoDescription: string
  templateSuffix: string
  visible: boolean
}

/** A new page starts hidden, as Shopify's Add page. */
const EMPTY: FormState = {
  title: '',
  handle: '',
  body: null,
  seoTitle: '',
  seoDescription: '',
  templateSuffix: '',
  visible: false,
}

const fromPage = (p: PageRow | null): FormState =>
  p
    ? {
        title: p.title,
        handle: p.handle,
        body: (p.body as RichTextValue | null) ?? null,
        seoTitle: p.seoTitle ?? '',
        seoDescription: p.seoDescription ?? '',
        templateSuffix: p.templateSuffix ?? '',
        visible: p.publishedAt !== null,
      }
    : EMPTY

/**
 * Online Store › Pages › a page, and Add page, as Shopify's: the slim "‹ Pages" bar (Duplicate,
 * View, More actions and the arrows on a saved page), the title over a card with Title and
 * Content, the search engine listing, our metafields; Visibility and Template on the side.
 * The page's layout lives in its theme template (Customize).
 */
export default function PageForm({
  page,
  suffixes,
  contentHref,
  storefrontOrigin,
  storeName,
  neighbours = { previous: null, next: null },
  fromSeo = false,
}: PageFormProps) {
  // Hooks
  const { form: copy } = useCopy(onlineStoreContent)
  const router = useRouter()
  const [form, setForm] = useState(() => fromPage(page))
  const [saved, setSaved] = useState(() => JSON.stringify(fromPage(page)))
  const [busy, setBusy] = useState(false)
  /* A template page with no text of its own shows where its content lives; this opens the box. */
  const [writing, setWriting] = useState(false)

  // Helpers
  const patch = (next: Partial<FormState>) => setForm((f) => ({ ...f, ...next }))

  /** The page's details as the API takes them, for both the first save and every later one. */
  const details = (id: string) => ({
    id,
    title: form.title,
    handle: form.handle || slugify(form.title),
    body: form.body as Record<string, unknown> | null,
    seoTitle: form.seoTitle || null,
    seoDescription: form.seoDescription || null,
    templateSuffix: form.templateSuffix || null,
    visible: form.visible,
  })

  // Event handlers
  const handleSave = async () => {
    if (!form.title.trim()) {
      toast.error(copy.failed)
      return
    }
    setBusy(true)
    try {
      if (page) {
        await api.pages.update(details(page.id))
        setSaved(JSON.stringify(form))
        toast.success(copy.saved)
        router.refresh()
        return
      }
      const created = await api.pages.create({
        title: form.title,
        handle: form.handle || slugify(form.title),
        templateSuffix: form.templateSuffix || null,
      })
      if (!created) throw new Error(copy.failed)
      await api.pages.update(details(created.id))
      setSaved(JSON.stringify(form))
      toast.success(copy.created)
      router.replace(routes.onlineStore.page(created.id))
    } catch (err) {
      toast.error(errorText(err, copy.failed))
    } finally {
      setBusy(false)
    }
  }

  // Render logic
  const dirty = JSON.stringify(form) !== saved
  const handle = form.handle || slugify(form.title)
  const path = handle === 'home' ? '/' : `/pages/${handle}`
  const fromTemplate = form.templateSuffix !== '' && isRichTextEmpty(form.body) && !writing
  const back = fromSeo ? routes.onlineStore.seo() : routes.onlineStore.pages()

  return (
    <PageBody>
      <MarketsTopBar
        section={{
          label: fromSeo ? copy.backSeo : copy.back,
          href: back,
          icon: FileText,
        }}
        back={back}
        actions={
          page ? (
            <PageFormBar
              page={page}
              liveHref={page.publishedAt ? `${storefrontOrigin}${path}` : null}
              neighbours={neighbours}
            />
          ) : null
        }
      />
      <MarketsDetailColumns
        title={page?.title || copy.addTitle}
        main={
          <>
            <Card inset={4}>
              <FieldGroup>
                <Field>
                  <FieldLabel htmlFor="page-title">{copy.title}</FieldLabel>
                  <Input
                    id="page-title"
                    value={form.title}
                    placeholder={copy.titlePlaceholder}
                    onChange={(e) => patch({ title: e.target.value })}
                  />
                </Field>
                {fromTemplate && contentHref ? (
                  <Alert tone="info">
                    <AlertDescription className="flex flex-col gap-3 text-body text-foreground">
                      <span>{copy.template.inTemplate(form.templateSuffix)}</span>
                      <span className="flex flex-wrap gap-2">
                        <Button nativeButton={false} render={<Link href={contentHref} />}>
                          {copy.template.inTemplateAction}
                        </Button>
                        <Button variant="ghost" onClick={() => setWriting(true)}>
                          {copy.template.writeHere}
                        </Button>
                      </span>
                    </AlertDescription>
                  </Alert>
                ) : (
                  <RichTextField
                    label={copy.content}
                    value={form.body}
                    onChange={(body) => patch({ body })}
                    minHeight={240}
                  />
                )}
              </FieldGroup>
            </Card>
            <PageSeoCard
              handle={handle}
              seoTitle={form.seoTitle}
              seoDescription={form.seoDescription}
              title={form.title}
              excerpt={richTextToPlainText(form.body).replace(/\s+/g, ' ')}
              storeName={storeName}
              storefrontOrigin={storefrontOrigin}
              onChange={patch}
            />
            {page ? <MetafieldsCard ownerType="page" ownerId={page.id} /> : null}
          </>
        }
        side={
          <>
            <PageVisibilityCard
              visible={form.visible}
              publishedAt={page?.publishedAt ?? null}
              onChange={(visible) => patch({ visible })}
            />
            <PageTemplateCard
              suffixes={suffixes}
              value={form.templateSuffix}
              contentHref={contentHref}
              onChange={(templateSuffix) => patch({ templateSuffix })}
            />
          </>
        }
      />
      <SaveBar
        open={dirty}
        message={copy.unsaved}
        saveLabel={busy ? copy.saving : copy.save}
        discardLabel={copy.discard}
        onSave={handleSave}
        onDiscard={() => setForm(JSON.parse(saved) as FormState)}
        saving={busy}
      />
    </PageBody>
  )
}
