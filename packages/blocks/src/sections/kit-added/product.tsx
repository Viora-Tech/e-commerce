import type { ComponentConfig } from '@puckeditor/core'
import KitAddOns, { type AddOnItem } from '../../components/blocks-kit/product-page/kit-add-ons'
import KitProductEmi from '../../components/blocks-kit/product-page/kit-product-emi'
import KitProductFolds from '../../components/blocks-kit/product-page/kit-product-folds'
import KitProductReviews from '../../components/blocks-kit/product-page/kit-product-reviews'
import KitProductSpecs from '../../components/blocks-kit/product-page/kit-product-specs'
import KitProductStock from '../../components/blocks-kit/product-page/kit-product-stock'
import KitProductTrail from '../../components/blocks-kit/product-page/kit-product-trail'
import KitProductTrust, {
  type KitProductTrustProps,
} from '../../components/blocks-kit/product-page/kit-product-trust'
import KitProductUpi from '../../components/blocks-kit/product-page/kit-product-upi'
import KitProductWriteUp from '../../components/blocks-kit/product-page/kit-product-write-up'
import KitSizeGuide from '../../components/blocks-kit/product-page/kit-size-guide'
import KitSizeTable from '../../components/blocks-kit/product-page/kit-size-table'
import BlocksCardHint from '../../components/blocks-theme/blocks-card-hint'
import {
  kitProductContent as copy,
  type kitProductChildren,
  type kitProductTypes,
} from '../../data/kit-added/product'
import { mainProductContent } from '../../data/zero-drift/main-product'
import { productSizeGuideContent as guide } from '../../data/zero-drift/product-size-guide'
import { productSizeTableContent as table } from '../../data/zero-drift/product-size-table'
import { sizeGuideRows, sizeTableRows } from '../../product-data'
import { specCells } from '../../product-specs'
import { richtextNode } from '../../richtext-node'
import type { ReviewsWidgetContext } from '../../types'
import type { BlocksKitOptions } from '../blocks-kit'
import { C, kitBlock, L, num, text, yesNo } from '../blocks-kit-fields'
import type { SectionMetadata } from '../dynamic'

type Added = (typeof kitProductTypes)[number] | (typeof kitProductChildren)[number]

const f = copy.fields
const d = copy.defaults
const area = (label: string, help?: string) =>
  ({ type: 'textarea', label, ...(help ? { help } : {}) }) as const
const str = (value: unknown) => (typeof value === 'string' ? value : '')
const rowsOf = <T extends object>(value: unknown) => (Array.isArray(value) ? (value as T[]) : [])
const summary = (key: string, fallback: string) => (item: Record<string, unknown>) =>
  str(item[key]) || fallback
/** A line in the editor where the block has nothing to draw; nothing on the shop. */
const hint = (editing: boolean, words: string) => (editing ? <BlocksCardHint text={words} /> : null)
/** The product's own fields, as the product route hands them (`metadata.productPage`). */
const fieldsOf = (meta: SectionMetadata | undefined) =>
  meta?.productPage?.fields ?? meta?.product?.fields

/** Product page blocks of the Blocks kit (names and words in `data/kit-added/product.ts`). */
export function kitAddedProduct(options: BlocksKitOptions): Record<Added, ComponentConfig> {
  return {
    KitProductTrail: kitBlock('KitProductTrail', {}, {}, ({ editing }, meta) =>
      meta?.product ? (
        <KitProductTrail
          product={meta.product}
          collection={meta.productPage?.collection ?? meta.product.collection}
        />
      ) : meta?.browseView?.kind === 'collection' ? (
        <KitProductTrail listing={meta.browseView} />
      ) : (meta?.pageView ?? meta?.blogView) ? (
        <KitProductTrail page={(meta.pageView ?? meta.blogView)?.title} />
      ) : (
        hint(editing, copy.hints.page)
      ),
    ),

    KitProductEmi: kitBlock('KitProductEmi', {}, {}, ({ editing }) => (
      <KitProductEmi editing={editing} />
    )),

    KitProductUpi: kitBlock(
      'KitProductUpi',
      {
        note: C(text(f.note)),
        heading: C(text(f.sheetTitle)),
        body: C({ type: 'richtext', label: f.sheetText }),
        helpLabel: C(text(f.helpLabel)),
        helpLink: C(text(f.helpLink)),
        previewPercent: C({ ...num(f.previewPercent, 0, 50), help: f.previewHelp }),
      },
      {
        note: d.upiNote,
        heading: '',
        body: '',
        helpLabel: '',
        helpLink: '',
        previewPercent: 2,
      },
      (p) => (
        <KitProductUpi
          note={str(p.note)}
          heading={str(p.heading)}
          body={richtextNode(p.body)}
          helpLabel={str(p.helpLabel)}
          helpLink={str(p.helpLink)}
          previewPercent={Number(p.previewPercent) || 0}
          editing={p.editing}
        />
      ),
    ),

    KitProductStock: kitBlock(
      'KitProductStock',
      { threshold: C(num(f.threshold, 1, 100)) },
      { threshold: 25 },
      (p) => <KitProductStock threshold={Number(p.threshold) || 1} />,
    ),

    KitProductSpecs: kitBlock(
      'KitProductSpecs',
      { lines: C(area(f.lines, f.linesHelp)) },
      { lines: d.specLines },
      (p, meta) => {
        const fields = fieldsOf(meta)
        return specCells(fields, str(p.lines)).length > 0 ? (
          <KitProductSpecs fields={fields} lines={str(p.lines)} />
        ) : (
          hint(p.editing, copy.hints.specs)
        )
      },
    ),

    KitProductTrust: kitBlock(
      'KitProductTrust',
      {
        tiles: C({
          type: 'array',
          label: f.tiles,
          max: 8,
          getItemSummary: summary('label', copy.newTile.label),
          defaultItemProps: { ...copy.newTile },
          arrayFields: {
            icon: {
              type: 'select',
              label: f.icon,
              options: mainProductContent.badgeIcons,
            },
            label: text(f.label),
          },
        }),
        askLabel: C(text(f.askLabel)),
        askNumber: C(text(f.askNumber)),
        askMessage: C(text(f.askMessage)),
      },
      {
        tiles: d.tiles.map((t) => ({ ...t })),
        askLabel: d.askLabel,
        askNumber: '',
        askMessage: d.askMessage,
      },
      (p) => (
        <KitProductTrust
          tiles={rowsOf<KitProductTrustProps['tiles'][number]>(p.tiles)}
          askLabel={str(p.askLabel)}
          askNumber={str(p.askNumber)}
          askMessage={str(p.askMessage)}
        />
      ),
    ),

    KitProductFolds: kitBlock(
      'KitProductFolds',
      {
        rows: C({
          type: 'array',
          label: f.rows,
          max: 8,
          getItemSummary: summary('title', copy.newRow.title),
          defaultItemProps: { ...copy.newRow },
          arrayFields: {
            title: text(f.title),
            field: text(f.field),
            text: { type: 'richtext', label: f.text },
          },
        }),
        specLines: C(area(f.specLines)),
        policies: C(yesNo(f.policies)),
      },
      { rows: d.rows.map((r) => ({ ...r })), specLines: d.sheetLines, policies: true },
      (p, meta) => (
        <KitProductFolds
          rows={rowsOf<{ title: string; field: string; text: string }>(p.rows).map((r) => ({
            title: str(r.title),
            field: str(r.field).trim(),
            text: richtextNode(r.text),
          }))}
          fields={fieldsOf(meta)}
          specLines={str(p.specLines)}
          policies={p.policies === false ? [] : (meta?.productPage?.policyPanels ?? [])}
        />
      ),
    ),

    KitProductWriteUp: kitBlock(
      'KitProductWriteUp',
      { contents: C(yesNo(f.contents)) },
      { contents: true },
      (p, meta) =>
        meta?.product ? (
          <KitProductWriteUp
            product={meta.product}
            contents={
              p.contents === false ? '' : (fieldsOf(meta)?.package_contents?.text.trim() ?? '')
            }
          />
        ) : (
          hint(p.editing, copy.hints.page)
        ),
    ),

    KitProductReviews: kitBlock(
      'KitProductReviews',
      { text: C({ type: 'richtext', label: f.emptyText }) },
      { text: '' },
      (p, meta) => {
        const reviews = meta?.appBlockContext?.reviews as ReviewsWidgetContext | undefined
        return reviews || str(p.text).trim() ? (
          <KitProductReviews reviews={reviews} text={richtextNode(p.text)} />
        ) : (
          hint(p.editing, copy.hints.page)
        )
      },
    ),

    KitAddOns: kitBlock(
      'KitAddOns',
      {
        heading: C(text(f.heading)),
        picks: C({ type: 'text', label: f.picks, productsPicker: true }),
        collection: C({ type: 'text', label: f.collection, collectionPicker: true }),
        limit: C(num(f.limit, 1, 8)),
        rules: C({
          type: 'array',
          label: f.rules,
          max: 12,
          getItemSummary: summary('words', f.rule),
          defaultItemProps: { ...copy.newRule },
          arrayFields: {
            collection: text(f.ruleCollection),
            titleHas: text(f.titleHas),
            titleNot: text(f.titleNot),
            alsoFrom: text(f.alsoFrom),
            words: text(f.words),
          },
        }),
        never: C(area(f.never, f.neverHelp)),
      },
      {
        heading: d.addOnsHeading,
        picks: '',
        collection: '',
        limit: 4,
        rules: [],
        never: '',
      },
      (p, meta) => {
        const items = rowsOf<AddOnItem>(p.resolved)
        return meta?.product && items.length > 0 ? (
          <KitAddOns productId={meta.product.id} heading={str(p.heading)} items={items} />
        ) : (
          hint(p.editing, meta?.product ? copy.hints.addOns : copy.hints.page)
        )
      },
      {
        resolveData: async ({ props }, { metadata }) => {
          const product = (metadata as SectionMetadata | undefined)?.product
          const resolved =
            product && options.loadAccessories
              ? await options
                  .loadAccessories({
                    productId: product.id,
                    handle: product.handle,
                    title: product.title,
                    picks: str(props.picks).split(',').filter(Boolean),
                    collection: str(props.collection),
                    rules: rowsOf(props.rules),
                    never: str(props.never),
                    limit: Math.min(8, Math.max(1, Number(props.limit) || 4)),
                  })
                  .catch(() => [])
              : []
          return { props: { ...props, resolved }, readOnly: { resolved: true } }
        },
      },
    ),

    KitSizeGuide: kitBlock(
      'KitSizeGuide',
      {
        heading: C(text(f.heading)),
        field: C(text(f.sizeField)),
        measure: C(text(f.measure)),
        unit: C(text(f.unit)),
        dims: C(text(f.dims)),
        tags: C(text(f.tags)),
        weight: C(text(f.weight)),
        note: C(area(f.sizeNote)),
      },
      {
        heading: guide.heading,
        field: 'size_guide',
        measure: guide.measureLabel,
        unit: guide.measureUnit,
        dims: guide.dimsLabel,
        tags: guide.tagsLabel,
        weight: guide.weightLabel,
        note: guide.note,
      },
      (p, meta) => {
        const sizes = sizeGuideRows(fieldsOf(meta)?.[str(p.field)]?.text).filter((s) => s.name)
        return sizes.length > 0 ? (
          <KitSizeGuide
            id={str(p.id)}
            heading={str(p.heading)}
            note={str(p.note)}
            sizes={sizes}
            labels={{
              measure: str(p.measure) || guide.measureLabel,
              unit: str(p.unit) || guide.measureUnit,
              dims: str(p.dims) || guide.dimsLabel,
              tags: str(p.tags) || guide.tagsLabel,
              weight: str(p.weight) || guide.weightLabel,
            }}
          />
        ) : (
          hint(p.editing, copy.hints.size)
        )
      },
    ),

    KitSizeTable: kitBlock(
      'KitSizeTable',
      {
        heading: C(text(f.heading)),
        field: C(text(f.tableField)),
        showUnits: L(yesNo(f.units)),
        note: C(area(f.sizeNote)),
      },
      { heading: table.heading, field: 'size_table', showUnits: true, note: table.note },
      (p, meta) => {
        const parsed = sizeTableRows(fieldsOf(meta)?.[str(p.field)]?.text)
        return parsed ? (
          <KitSizeTable
            heading={str(p.heading)}
            regionLabel={str(p.heading) || table.regionLabel}
            note={str(p.note)}
            showUnits={p.showUnits !== false}
            head={parsed.head}
            rows={parsed.rows}
          />
        ) : (
          hint(p.editing, copy.hints.size)
        )
      },
    ),
  }
}
