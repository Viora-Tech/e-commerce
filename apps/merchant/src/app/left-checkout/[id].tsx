import { useLocalSearchParams } from 'expo-router'
import { Check, Link2Off, Mail, MessageCircle, Phone, PhoneOff, SearchX } from 'lucide-react-native'
import { useState } from 'react'
import { View } from 'react-native'
import BasketEmailSheet from '@/components/basket-email-sheet'
import BasketHeroCard from '@/components/basket-hero-card'
import BasketItemsCard from '@/components/basket-items-card'
import BasketMessageCard from '@/components/basket-message-card'
import EmptyCard from '@/components/empty-card'
import ErrorCard from '@/components/error-card'
import IconButton from '@/components/icon-button'
import NoticeCard from '@/components/notice-card'
import PageHeader from '@/components/page-header'
import PillButton from '@/components/pill-button'
import Screen from '@/components/screen'
import SkeletonRows from '@/components/skeleton-rows'
import StaggerItem from '@/components/stagger-item'
import { unfinishedHi } from '@/data/hi/unfinished'
import { unfinishedCopy } from '@/data/unfinished'
import { useBasketMessage } from '@/hooks/use-basket-message'
import { useCan } from '@/hooks/use-member'
import { useBasket } from '@/hooks/use-unfinished'
import { errorMessage } from '@/lib/auth-api'
import { openCall, openWhatsapp } from '@/lib/contact'
import { fill, useCopy } from '@/lib/copy'
import { clock, daysAgo, shortDate } from '@/lib/format'

/** One basket left at checkout (Figma V2): what is in it, and a WhatsApp message to bring it back. */
export default function LeftCheckoutScreen() {
  // Hooks
  const { id } = useLocalSearchParams<{ id: string }>()
  const copy = useCopy(unfinishedCopy, unfinishedHi)
  const can = useCan()
  const basket = useBasket(id)
  const message = useBasketMessage(basket.data)
  const [emailing, setEmailing] = useState(false)
  const [emailed, setEmailed] = useState(false)

  // Render logic
  const { detail: words } = copy
  const b = basket.data
  const name = b?.customerName ?? b?.email ?? b?.phone ?? copy.noName
  const phone = b?.phone?.trim() || null
  const link = b?.recoveryUrl ?? null
  const ago = b ? daysAgo(b.updatedAt) : 0
  const left = ago === 0 ? words.leftToday : ago === 1 ? words.leftYesterday : words.leftOn
  const canEmail = !!b?.email && !b.recovered && can('orders.write')
  const canWhatsapp = !!b && !b.recovered && !!phone && !!link
  const notFound = (basket.error as { code?: unknown } | null)?.code === 'NOT_FOUND'

  return (
    <Screen
      withTabBar={false}
      header={
        <PageHeader
          back
          eyebrow={
            b ? fill(left, { time: clock(b.updatedAt), day: shortDate(b.updatedAt) }) : undefined
          }
          title={b ? name : copy.title}
          action={
            b ? (
              <View className="flex-row gap-2">
                {phone ? (
                  <IconButton
                    icon={Phone}
                    label={words.call}
                    onPress={() => openCall(phone, words.noApp)}
                  />
                ) : null}
                {canEmail ? (
                  <IconButton icon={Mail} label={words.email} onPress={() => setEmailing(true)} />
                ) : null}
              </View>
            ) : undefined
          }
        />
      }
      refreshing={basket.isRefetching}
      onRefresh={() => basket.refetch()}
      footer={
        canWhatsapp && message.text ? (
          <PillButton
            label={copy.message.open}
            arrow
            icon={MessageCircle}
            haptic
            onPress={() => openWhatsapp(phone, words.noApp, message.text ?? '')}
          />
        ) : undefined
      }
    >
      {basket.isPending ? (
        <SkeletonRows rows={4} />
      ) : !b ? (
        notFound ? (
          <EmptyCard icon={SearchX} title={words.notFound} />
        ) : (
          <ErrorCard message={errorMessage(basket.error)} onRetry={() => basket.refetch()} />
        )
      ) : (
        <>
          <StaggerItem index={0}>
            <BasketHeroCard basket={b} />
          </StaggerItem>
          {emailed ? (
            <NoticeCard icon={Check} title={copy.emailSheet.sent} body={b.email ?? ''} />
          ) : null}
          <StaggerItem index={1}>
            <BasketItemsCard lines={b.lines} />
          </StaggerItem>
          <StaggerItem index={2}>
            {canWhatsapp ? (
              <BasketMessageCard {...message.card} phone={phone} />
            ) : b.recovered ? (
              <NoticeCard icon={Check} title={words.won} body={words.wonBody} />
            ) : !phone ? (
              <NoticeCard
                icon={PhoneOff}
                title={words.noPhone}
                body={canEmail ? words.noPhoneEmail : words.noPhoneBody}
              />
            ) : (
              <NoticeCard icon={Link2Off} title={words.noLink} body={words.noLinkBody} />
            )}
          </StaggerItem>
          {b.email ? (
            <BasketEmailSheet
              basket={b}
              email={b.email}
              name={name}
              open={emailing}
              onClose={() => setEmailing(false)}
              onSent={() => setEmailed(true)}
            />
          ) : null}
        </>
      )}
    </Screen>
  )
}
