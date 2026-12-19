import { Image } from 'expo-image'
import { useState } from 'react'
import { Text, View } from 'react-native'
import { returnsHi } from '@/data/hi/returns'
import { returnsCopy } from '@/data/returns'
import { fill, useCopy } from '@/lib/copy'
import { photoUrl } from '@/lib/photo-url'
import type { ReturnDetail } from '@/lib/return-types'
import { reasonWords } from '@/lib/return-words'
import BottomSheet from './bottom-sheet'
import Eyebrow from './eyebrow'
import PillButton from './pill-button'
import PressScale from './press-scale'
import TrayCard from './tray-card'

type ReturnSaysCardProps = { detail: ReturnDetail }

const FILL = { width: '100%', height: '100%' } as const

/** The customer's side of a return (Figma V2): the reason, their words and their photos. */
export default function ReturnSaysCard({ detail: r }: ReturnSaysCardProps) {
  // Hooks
  const copy = useCopy(returnsCopy, returnsHi)
  const [at, setAt] = useState(0)
  const [looking, setLooking] = useState(false)

  // Helpers
  const placeOf = (i: number) => fill(copy.detail.photoOf, { n: i + 1, total: r.photos.length })

  // Event handlers
  const handleLook = (i: number) => {
    setAt(i)
    setLooking(true)
  }

  // Render logic
  const { detail: words } = copy
  const reason = reasonWords(r, copy)
  const photo = r.photos[at]

  return (
    <TrayCard gapClass="gap-3">
      <Eyebrow>{words.says}</Eyebrow>
      {reason ? <Text className="font-body-semibold text-row text-ink">{reason}</Text> : null}
      <Text className={`font-body text-row ${r.customerNote ? 'text-ink' : 'text-muted'}`}>
        {r.customerNote ? `“${r.customerNote}”` : words.noNote}
      </Text>
      {r.photos.length > 0 ? (
        <View className="flex-row flex-wrap gap-2">
          {r.photos.map((url, i) => (
            <PressScale
              key={url}
              accessibilityRole="imagebutton"
              accessibilityLabel={placeOf(i)}
              onPress={() => handleLook(i)}
              className="size-[4.5rem] overflow-hidden rounded-photo bg-chip"
            >
              <Image
                source={{ uri: photoUrl(url) }}
                contentFit="cover"
                transition={150}
                style={FILL}
              />
            </PressScale>
          ))}
        </View>
      ) : null}
      {r.videoUrl ? (
        <Text className="font-body text-note text-muted">{words.videoOnComputer}</Text>
      ) : null}
      <BottomSheet open={looking} onClose={() => setLooking(false)}>
        <View className="h-96 overflow-hidden rounded-card bg-chip">
          {photo ? (
            <Image
              source={{ uri: photoUrl(photo) }}
              accessibilityLabel={placeOf(at)}
              contentFit="contain"
              transition={150}
              style={FILL}
            />
          ) : null}
        </View>
        <PillButton label={words.close} tone="light" onPress={() => setLooking(false)} />
      </BottomSheet>
    </TrayCard>
  )
}
