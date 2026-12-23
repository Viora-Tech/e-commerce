import { Check } from 'lucide-react-native'
import { useEffect } from 'react'
import { AccessibilityInfo, Pressable, Text, View } from 'react-native'
import Animated, {
  FadeOut,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated'
import { successHi } from '@/data/hi/success'
import { successCopy } from '@/data/success'
import { useKept } from '@/hooks/use-kept'
import { useTheme } from '@/hooks/use-theme'
import { fill, useCopy } from '@/lib/copy'
import { answerHaptic, BOUNCE_SPRING, EASE_OUT } from '@/lib/motion'
import { hideSuccess, SUCCESS_ID, SUCCESS_MS, type SuccessNote, successNote } from '@/lib/success'
import { cardShadow } from '@/lib/theme'

/** The card grows from a little smaller, so it settles in place instead of jumping. */
const FROM_SCALE = 0.92
/** The tick starts smaller still and lands with one soft bounce. */
const TICK_FROM = 0.6
const ENTER_MS = 220

/** The tick's words in the member's language; empty when none shows. */
function useMessage(note: SuccessNote | null): string {
  const copy = useCopy(successCopy, successHi)
  return note ? fill(copy[note.key], note.vars) : ''
}

/**
 * The success tick over any page (lib/success.ts, `showSuccess`): a centred card with a big round
 * tick and a few words, a soft success buzz, read out by the screen reader. It closes by itself
 * after two seconds or on a tap. With reduced motion it only fades.
 */
export default function SuccessOverlay() {
  // Hooks
  const copy = useCopy(successCopy, successHi)
  const { colors } = useTheme()
  const reduced = useReducedMotion()
  const note = useKept(successNote, SUCCESS_ID)
  const message = useMessage(note)
  const shown = useSharedValue(0)
  const tick = useSharedValue(1)
  const card = useAnimatedStyle(() => ({
    opacity: shown.get(),
    transform: [{ scale: reduced ? 1 : FROM_SCALE + (1 - FROM_SCALE) * shown.get() }],
  }))
  const mark = useAnimatedStyle(() => ({ transform: [{ scale: tick.get() }] }))

  useEffect(() => {
    if (!note) return
    answerHaptic(true)
    AccessibilityInfo.announceForAccessibility(message)
    shown.set(0)
    shown.set(withTiming(1, { duration: reduced ? 160 : ENTER_MS, easing: EASE_OUT }))
    tick.set(reduced ? 1 : TICK_FROM)
    if (!reduced) tick.set(withSpring(1, BOUNCE_SPRING))
    const timer = setTimeout(() => hideSuccess(note.id), SUCCESS_MS)
    return () => clearTimeout(timer)
  }, [note, message, reduced, shown, tick])

  // Early returns
  if (!note) return null

  return (
    <Animated.View
      key={note.id}
      exiting={FadeOut.duration(160)}
      className="absolute inset-0 items-center justify-center px-10"
    >
      <Pressable
        accessibilityRole="alert"
        accessibilityLabel={message}
        accessibilityHint={copy.closeHint}
        onPress={() => hideSuccess(note.id)}
        className="absolute inset-0"
      />
      <Animated.View
        pointerEvents="none"
        style={[cardShadow(colors), card]}
        className="min-w-[12rem] max-w-full items-center gap-4 rounded-card bg-surface px-8 py-7"
      >
        <Animated.View style={mark}>
          <View className="size-16 items-center justify-center rounded-full bg-ok-soft">
            <Check size={34} color={colors['ok-ink']} strokeWidth={2.75} />
          </View>
        </Animated.View>
        <Text className="text-center font-body-semibold text-lead tracking-name text-ink">
          {message}
        </Text>
      </Animated.View>
    </Animated.View>
  )
}
