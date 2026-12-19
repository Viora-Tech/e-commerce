import { Check, Copy, MapPin } from 'lucide-react-native'
import { useEffect, useState } from 'react'
import { AccessibilityInfo, Clipboard, Text, View } from 'react-native'
import { customersCopy } from '@/data/customers'
import { customersHi } from '@/data/hi/customers'
import { useCopy } from '@/lib/copy'
import { tapHaptic } from '@/lib/motion'
import IconButton from './icon-button'
import IconTile from './icon-tile'
import TrayCard from './tray-card'

type Address = {
  name?: string | null
  line1: string
  line2?: string | null
  city: string
  pincode: string
  phone?: string | null
}

type CustomerAddressCardProps = { address: Address }

/** How long the tick stays after copying. */
const TICK_MS = 2000

/** The customer's address with a copy button (Figma V2). */
export default function CustomerAddressCard({ address }: CustomerAddressCardProps) {
  // Hooks
  const copy = useCopy(customersCopy, customersHi)
  const [copied, setCopied] = useState(false)

  useEffect(() => {
    if (!copied) return
    const timer = setTimeout(() => setCopied(false), TICK_MS)
    return () => clearTimeout(timer)
  }, [copied])

  // Event handlers
  const handleCopy = () => {
    // React Native's own clipboard: the newer Expo one is a package this app does not have.
    Clipboard.setString([address.name, street, place, address.phone].filter(Boolean).join('\n'))
    tapHaptic()
    AccessibilityInfo.announceForAccessibility(copy.detail.copied)
    setCopied(true)
  }

  // Render logic
  const street = [address.line1, address.line2].filter(Boolean).join(', ')
  const place = `${address.city} ${address.pincode}`

  return (
    <TrayCard>
      <View className="flex-row items-center gap-3">
        <IconTile icon={MapPin} />
        <View className="min-w-0 flex-1 gap-0.5">
          <Text numberOfLines={2} className="font-body-semibold text-body text-ink">
            {street}
          </Text>
          <Text className="font-body text-small text-muted">
            {copied ? copy.detail.copied : [place, address.phone].filter(Boolean).join(' · ')}
          </Text>
        </View>
        <IconButton
          tone="card"
          icon={copied ? Check : Copy}
          label={copy.detail.copyAddress}
          onPress={handleCopy}
        />
      </View>
    </TrayCard>
  )
}
