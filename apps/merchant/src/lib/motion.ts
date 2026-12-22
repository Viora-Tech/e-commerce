import * as Haptics from 'expo-haptics'
import { Platform } from 'react-native'
import { Easing, FadeIn } from 'react-native-reanimated'

/**
 * The app's motion settings, after the web's motion tokens (docs/conventions.md, "Motion"):
 * presses scale to 0.97 (cards 0.98), entries ease out and stay under 300ms, and every piece
 * turns its movement off when the phone asks for reduced motion.
 */

/** Pressed buttons. */
export const PRESS_SCALE = 0.97
/** Pressed cards and list rows: bigger things move less. */
export const CARD_PRESS_SCALE = 0.98

/** Quick and firm, so a press answers at once and springs back without a wobble. */
export const PRESS_SPRING = { damping: 20, stiffness: 450, mass: 0.6 }
/** Something gliding to a new place (the tab bar pill's front edge). */
export const LEAD_SPRING = { damping: 24, stiffness: 320, mass: 0.8 }
/** The pill's back edge, a little behind the front one. */
export const TRAIL_SPRING = { damping: 26, stiffness: 190, mass: 0.9 }
/** The small settle at the end of the tab icon's bounce. */
export const BOUNCE_SPRING = { damping: 9, stiffness: 320, mass: 0.6 }

/** `--ease-out` on the web: anything entering or leaving. */
export const EASE_OUT = Easing.bezier(0.23, 1, 0.32, 1)

/** A list row's entry. */
export const ENTER_MS = 280
/** Skeleton to content: figures fade in where the grey shapes were. */
export const REVEAL = FadeIn.duration(240).easing(EASE_OUT)
/** Gap between one row's entry and the next. */
export const STAGGER_MS = 45
/** Rows after this many enter together, so a long list never makes anyone wait. */
export const STAGGER_CAP = 8

/** How long a closing sheet needs before another page, app or share panel may come over it. */
const SHEET_AWAY_MS = 320

/** Runs once the sheet is gone: iOS drops a share panel that is asked for while a sheet closes. */
export function afterSheet(run: () => void): void {
  setTimeout(run, SHEET_AWAY_MS)
}

/**
 * For a sheet that also runs it from `onGone`: an iPhone still closing the sheet drops a share
 * panel without a word, so there this is only the late safety net.
 */
export function afterSheetGone(run: () => void): void {
  setTimeout(run, Platform.OS === 'ios' ? 1000 : SHEET_AWAY_MS)
}

/** Numbers counting up to a new value. */
export const COUNT_MS = 650

/** A light tap on the phone for actions that matter (send code, verify, switch store). */
export function tapHaptic(): void {
  Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => undefined)
}

/** The faint tick of a picker: another tab or filter is now open. Only on a real change. */
export function selectHaptic(): void {
  Haptics.selectionAsync().catch(() => undefined)
}

/** Felt without looking at the screen: a box is on the list, or this one is not right. */
export function answerHaptic(good: boolean): void {
  const { Success, Warning } = Haptics.NotificationFeedbackType
  Haptics.notificationAsync(good ? Success : Warning).catch(() => undefined)
}
