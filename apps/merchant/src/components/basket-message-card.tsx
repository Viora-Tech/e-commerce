import { Check, MessageCircle, Pencil } from 'lucide-react-native'
import { useState } from 'react'
import { Text, TextInput, View } from 'react-native'
import { discountsCopy } from '@/data/discounts'
import { discountsHi } from '@/data/hi/discounts'
import { unfinishedHi } from '@/data/hi/unfinished'
import { unfinishedCopy } from '@/data/unfinished'
import { useTheme } from '@/hooks/use-theme'
import { errorMessage } from '@/lib/auth-api'
import { fill, useCopy } from '@/lib/copy'
import { type DiscountItem, discountValue } from '@/lib/discount-words'
import { ICON_STROKE } from '@/lib/theme'
import { type MessageKind, phoneWords } from '@/lib/unfinished'
import ChoiceChips from './choice-chips'
import IconButton from './icon-button'
import SkeletonBlock from './skeleton-block'
import TrayCard from './tray-card'

type BasketMessageCardProps = {
  phone: string
  kind: MessageKind
  kinds: MessageKind[]
  text: string
  /** The text still leads back to the basket. */
  hasLink: boolean
  /** The codes that work for this basket; undefined while they are read. */
  codes: (DiscountItem & { code: string })[] | undefined
  codesError: unknown
  code: string | null
  onKind: (kind: MessageKind) => void
  onCode: (code: string) => void
  onText: (text: string) => void
}

/** The WhatsApp message (Figma V2 Left checkout): three to start from, each open to change. */
export default function BasketMessageCard({
  phone,
  kind,
  kinds,
  text,
  hasLink,
  codes,
  codesError,
  code,
  onKind,
  onCode,
  onText,
}: BasketMessageCardProps) {
  // Hooks
  const { message: copy } = useCopy(unfinishedCopy, unfinishedHi)
  const { value: values } = useCopy(discountsCopy, discountsHi)
  const { scheme, colors } = useTheme()
  const [editing, setEditing] = useState(false)

  // Render logic
  // Without a code picked there is no message to show yet.
  const ready = kind !== 'code' || code !== null

  return (
    <TrayCard gapClass="gap-3">
      <View className="flex-row items-center gap-2.5">
        <MessageCircle size={18} color={colors.ink} strokeWidth={ICON_STROKE} />
        <Text numberOfLines={1} className="min-w-0 flex-1 font-body-medium text-body text-ink">
          {fill(copy.to, { phone: phoneWords(phone) })}
        </Text>
        {ready ? (
          <IconButton
            tone="card"
            icon={editing ? Check : Pencil}
            label={editing ? copy.done : copy.edit}
            onPress={() => setEditing(!editing)}
          />
        ) : null}
      </View>
      {ready ? (
        editing ? (
          <TextInput
            accessibilityLabel={copy.field}
            value={text}
            onChangeText={onText}
            autoFocus
            multiline
            maxLength={1000}
            textAlignVertical="top"
            keyboardAppearance={scheme}
            className="min-h-24 rounded-field border-[0.09375rem] border-ink bg-chip p-3.5 font-body text-body text-ink"
          />
        ) : (
          <View className="rounded-field border-[0.09375rem] border-transparent bg-chip p-3.5">
            <Text className="font-body text-body text-ink">{text}</Text>
          </View>
        )
      ) : null}
      <ChoiceChips
        label={copy.kind}
        options={kinds.map((value) => ({ value, label: copy.kinds[value] }))}
        value={kind}
        onChange={onKind}
      />
      {kind === 'code' ? (
        codesError ? (
          <Text accessibilityRole="alert" className="font-body text-small text-bad">
            {errorMessage(codesError) ?? copy.codesFailed}
          </Text>
        ) : !codes ? (
          <SkeletonBlock className="h-11 w-2/3 rounded-full" />
        ) : codes.length === 0 ? (
          <Text className="font-body text-small text-muted">{copy.noCodes}</Text>
        ) : (
          <ChoiceChips
            label={copy.pickCode}
            options={codes.map((d) => ({
              value: d.code,
              label: `${d.code} · ${discountValue(d, values)}`,
            }))}
            value={code ?? ''}
            onChange={onCode}
          />
        )
      ) : null}
      {ready ? (
        <Text className={`font-body text-small ${hasLink ? 'text-muted' : 'text-warn-ink'}`}>
          {hasLink ? copy.hint : copy.noLinkInText}
        </Text>
      ) : null}
    </TrayCard>
  )
}
