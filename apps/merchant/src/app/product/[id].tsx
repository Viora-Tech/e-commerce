import { useLocalSearchParams } from 'expo-router'
import { Globe, SearchX, Share2, Store } from 'lucide-react-native'
import { Share, Text, View } from 'react-native'
import EmptyCard from '@/components/empty-card'
import ErrorCard from '@/components/error-card'
import HeaderMenu, { type HeaderMenuItem } from '@/components/header-menu'
import PageHeader from '@/components/page-header'
import PhotoAdd from '@/components/photo-add'
import ProductPhotos from '@/components/product-photos'
import ProductPriceCard from '@/components/product-price-card'
import ProductSaveBar from '@/components/product-save-bar'
import ProductSaveSheet from '@/components/product-save-sheet'
import ProductSkeleton from '@/components/product-skeleton'
import ProductStockCard from '@/components/product-stock-card'
import ProductVariantPricesCard from '@/components/product-variant-prices-card'
import Screen from '@/components/screen'
import StaggerItem from '@/components/stagger-item'
import SwitchRow from '@/components/switch-row'
import TrayCard from '@/components/tray-card'
import { commonCopy } from '@/data/common'
import { commonHi } from '@/data/hi/common'
import { productsHi } from '@/data/hi/products'
import { productsCopy } from '@/data/products'
import { useCanAddPhotos } from '@/hooks/use-add-photo'
import { useCan } from '@/hooks/use-member'
import { useProductEditor } from '@/hooks/use-product-editor'
import {
  useCanEditStock,
  useProduct,
  useProductSales,
  useProductStats,
  useStockLocation,
} from '@/hooks/use-products'
import { useStoreOrigin } from '@/hooks/use-store-origin'
import { errorMessage } from '@/lib/auth-api'
import { openAdmin, openPage } from '@/lib/contact'
import { fill, useCopy } from '@/lib/copy'
import { samePrice } from '@/lib/product-edit'

/** The server's own default, until the store's answer is in. */
const LOW_DEFAULT = 5

/** One product (Figma V2): photos, price, on or off the store, and stock, saved together. */
export default function ProductScreen() {
  // Hooks
  const { id } = useLocalSearchParams<{ id: string }>()
  const copy = useCopy(productsCopy, productsHi)
  const common = useCopy(commonCopy, commonHi)
  const origin = useStoreOrigin()
  const can = useCan()
  const product = useProduct(id)
  const sales = useProductSales(id, can('orders.read'))
  const stats = useProductStats()
  const stockRights = useCanEditStock()
  const canAddPhotos = useCanAddPhotos()
  const location = useStockLocation(stockRights)
  const edit = useProductEditor(product.data, location.data?.id ?? null)

  // Render logic
  const p = product.data
  const { changes, sheet } = edit
  const n = p?.variants.length ?? 0
  const eyebrow = p
    ? [p.productType, n === 1 ? copy.variantOne : fill(copy.variants, { n })]
        .filter(Boolean)
        .join(' · ')
    : undefined
  const canEdit = can('products.write')
  const live = p ? (edit.draft.live ?? p.status === 'active') : false

  // A draft has no page shoppers can open, so there is no link to it yet.
  const url = p?.status === 'active' && origin.data ? `${origin.data}/products/${p.handle}` : null
  const menu: HeaderMenuItem[] = [
    ...(url
      ? [
          {
            key: 'view',
            icon: Store,
            label: copy.page.viewOnStore,
            onPress: () => openPage(url, common.noBrowser),
          },
          {
            key: 'share',
            icon: Share2,
            label: copy.page.share,
            onPress: () => {
              Share.share({ message: url }).catch(() => undefined)
            },
          },
        ]
      : []),
    {
      key: 'browser',
      icon: Globe,
      label: common.openBrowser,
      onPress: () => openAdmin(`/products/${id}`, common.noBrowser),
    },
  ]

  return (
    <Screen
      header={
        <PageHeader
          back
          eyebrow={eyebrow}
          title={p?.title ?? ''}
          action={p ? <HeaderMenu title={p.title} items={menu} /> : undefined}
        />
      }
      withTabBar={false}
      refreshing={product.isRefetching && !edit.busy}
      onRefresh={() => product.refetch()}
      footer={
        edit.dirty && changes ? (
          <ProductSaveBar
            changes={changes.count}
            blocked={changes.problems.length > 0}
            onDiscard={edit.discard}
            onSave={sheet.ask}
          />
        ) : undefined
      }
    >
      {product.isPending ? <ProductSkeleton /> : null}
      {product.isError ? (
        <ErrorCard message={errorMessage(product.error)} onRetry={() => product.refetch()} />
      ) : null}
      {product.isSuccess && !p ? <EmptyCard icon={SearchX} title={copy.page.notFound} /> : null}
      {p && changes ? (
        <>
          {edit.notice ? (
            <TrayCard>
              <Text accessibilityRole="alert" className="font-body-medium text-body text-bad">
                {edit.notice}
              </Text>
            </TrayCard>
          ) : null}
          <StaggerItem index={0}>
            <View className="gap-2.5">
              <ProductPhotos images={p.images} />
              {canAddPhotos ? (
                <PhotoAdd
                  productId={p.id}
                  name={p.title}
                  live={p.status === 'active'}
                  held={p.images.length}
                />
              ) : null}
            </View>
          </StaggerItem>
          <StaggerItem index={1}>
            <ProductPriceCard
              product={p}
              draft={edit.draft}
              problems={changes.problems}
              canEdit={canEdit}
              sold={sales.data?.units}
              onPrice={edit.setPriceForAll}
            />
          </StaggerItem>
          {canEdit && p.status !== 'archived' ? (
            <StaggerItem index={2}>
              <TrayCard>
                <SwitchRow
                  label={copy.page.switchLabel}
                  body={live ? copy.page.switchOn : copy.page.switchOff}
                  value={live}
                  onChange={edit.setLive}
                />
              </TrayCard>
            </StaggerItem>
          ) : null}
          {samePrice(p.variants) ? null : (
            <StaggerItem index={3}>
              <ProductVariantPricesCard
                product={p}
                draft={edit.draft}
                problems={changes.problems}
                canEdit={canEdit}
                onPrice={edit.setPrice}
              />
            </StaggerItem>
          )}
          <StaggerItem index={4}>
            <ProductStockCard
              product={p}
              draft={edit.draft}
              lowThreshold={stats.data?.lowStockThreshold ?? LOW_DEFAULT}
              canEdit={stockRights && !!location.data}
              onDelta={edit.setDelta}
            />
          </StaggerItem>
          <ProductSaveSheet
            product={p}
            changes={sheet.changes ?? changes}
            open={sheet.open}
            busy={edit.busy}
            error={sheet.error}
            locationName={location.data?.name ?? ''}
            onSave={sheet.save}
            onClose={sheet.close}
          />
        </>
      ) : null}
    </Screen>
  )
}
