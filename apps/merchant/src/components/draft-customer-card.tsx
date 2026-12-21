import { MapPin, Pencil, UserPlus } from 'lucide-react-native'
import { useState } from 'react'
import { Text, View } from 'react-native'
import { customersCopy } from '@/data/customers'
import { customersHi } from '@/data/hi/customers'
import { newOrderHi } from '@/data/hi/new-order'
import { newOrderCopy } from '@/data/new-order'
import type { DraftOrder } from '@/hooks/use-draft-order'
import { useTheme } from '@/hooks/use-theme'
import { fill, useCopy } from '@/lib/copy'
import { ordersWord } from '@/lib/customer-words'
import { ships } from '@/lib/draft-form'
import { money } from '@/lib/format'
import { ICON_STROKE } from '@/lib/theme'
import AvatarInitial from './avatar-initial'
import Divider from './divider'
import DraftAddressSheet from './draft-address-sheet'
import DraftContactSheet from './draft-contact-sheet'
import DraftCustomerSheet from './draft-customer-sheet'
import MenuRow from './menu-row'
import PressScale from './press-scale'
import TrayCard from './tray-card'

type DraftCustomerCardProps = { order: DraftOrder }

const FILL = { flex: 1, minWidth: 0 } as const

type Sheet = 'customer' | 'contact' | 'address'

/** Who the order is for and where it goes (Figma V2 New order). */
export default function DraftCustomerCard({ order }: DraftCustomerCardProps) {
  // Hooks
  const copy = useCopy(newOrderCopy, newOrderHi)
  const people = useCopy(customersCopy, customersHi)
  const { colors } = useTheme()
  // A new key per opening, so a sheet starts from what the order says now.
  const [sheet, setSheet] = useState<{ n: number; open: Sheet | null }>({ n: 0, open: null })

  // Event handlers
  const show = (open: Sheet) => () => setSheet((s) => ({ n: s.n + 1, open }))
  const handleClose = () => setSheet((s) => ({ ...s, open: null }))

  // Render logic
  const { customer, address, billing, items } = order.form
  const name = customer ? customer.name || customer.email || customer.phone || people.unnamed : ''
  const history =
    customer?.orders === null || customer?.orders === undefined
      ? null
      : customer.orders === 0
        ? people.noOrders
        : fill(copy.customer.summary, {
            orders: ordersWord(customer.orders, people),
            spent: money(customer.spentPaise ?? 0),
          })
  const reach = [customer?.email, customer?.phone].filter(Boolean).join(' · ')
  const needsAddress = items.length === 0 || ships(items) || address !== null
  const place = address
    ? [
        [address.line1, address.line2].filter(Boolean).join(', '),
        [[address.city, address.pincode].filter(Boolean).join(' '), address.phone]
          .filter(Boolean)
          .join(' · '),
      ]
    : []
  const company = billing && billing !== 'keep' ? billing.businessName || billing.name : null

  return (
    <>
      <TrayCard inset="list">
        {customer ? (
          <View className="flex-row items-center gap-3 p-2.5">
            <AvatarInitial name={name} />
            <PressScale
              boxStyle={FILL}
              accessibilityRole="button"
              accessibilityLabel={`${name}. ${copy.customer.editTitle}`}
              onPress={show('contact')}
              className="gap-0.5"
            >
              <Text numberOfLines={1} className="font-body-semibold text-row text-ink">
                {name}
              </Text>
              {history ? (
                <Text numberOfLines={1} className="font-body text-note text-muted">
                  {history}
                </Text>
              ) : null}
              <Text numberOfLines={1} className="font-body text-note text-muted">
                {customer.email ? reach : copy.customer.noEmail}
              </Text>
              {company ? (
                <Text numberOfLines={1} className="font-body text-note text-muted">
                  {fill(copy.customer.bill, { name: company })}
                </Text>
              ) : null}
            </PressScale>
            <PressScale
              accessibilityRole="button"
              onPress={show('customer')}
              className="min-h-11 items-center justify-center rounded-full bg-chip px-4"
            >
              <Text className="font-body-medium text-note text-ink">{copy.customer.change}</Text>
            </PressScale>
          </View>
        ) : (
          <MenuRow icon={UserPlus} label={copy.customer.add} onPress={show('customer')} />
        )}
        {customer && needsAddress ? (
          <>
            <Divider />
            {address ? (
              <PressScale
                accessibilityRole="button"
                accessibilityLabel={`${place.join(', ')}. ${copy.address.edit}`}
                onPress={show('address')}
                className="flex-row items-center gap-3 rounded-tile p-3 active:bg-chip"
              >
                <MapPin size={18} color={colors.muted} strokeWidth={ICON_STROKE} />
                <View className="min-w-0 flex-1">
                  {place.filter(Boolean).map((line) => (
                    <Text key={line} numberOfLines={2} className="font-body text-body text-ink">
                      {line}
                    </Text>
                  ))}
                </View>
                <Pencil size={17} color={colors.muted} strokeWidth={ICON_STROKE} />
              </PressScale>
            ) : (
              <MenuRow icon={MapPin} label={copy.address.add} onPress={show('address')} />
            )}
          </>
        ) : null}
      </TrayCard>
      <DraftCustomerSheet
        key={`customer-${sheet.n}`}
        open={sheet.open === 'customer'}
        onPick={order.pickCustomer}
        onContact={order.setContact}
        onClose={handleClose}
      />
      {customer ? (
        <DraftContactSheet
          key={`contact-${sheet.n}`}
          open={sheet.open === 'contact'}
          customer={customer}
          onSave={order.setContact}
          onClose={handleClose}
        />
      ) : null}
      <DraftAddressSheet
        key={`address-${sheet.n}`}
        open={sheet.open === 'address'}
        value={address}
        customer={customer}
        draftId={order.id}
        onSave={order.setAddress}
        onClose={handleClose}
      />
    </>
  )
}
