/**
 * More icons, kept beside `./icons.tsx` (which is at its size cap) and re-exported from it, so
 * call sites still import everything from `@commerce/ui/icons`.
 */
import {
  AddCircleIcon,
  AppWindowIcon,
  Archive01Icon,
  CircleIcon,
  Coins01Icon,
  ArrowShrink02Icon as CornersIn,
  ArrowExpand01Icon as CornersOut,
  EarthIcon,
  Flag02Icon,
  HighlighterIcon,
  LeftToRightListBulletIcon as ListBullets,
  LeftToRightListNumberIcon as ListNumbers,
  MinusSignIcon as Minus,
  PauseIcon,
  Cursor01Icon as PhCursor,
  PinIcon,
  PinOffIcon,
  PlayIcon,
  HelpCircleIcon as Question,
  QuoteDownIcon as Quotes,
  ReturnRequestIcon,
  SidebarLeftIcon as SidebarSimple,
  SparklesIcon,
  Layers01Icon as Stack,
  Tag01Icon,
  TextBoldIcon as TextB,
  TextItalicIcon as TextItalic,
  TextStrikethroughIcon as TextStrikethrough,
  TextUnderlineIcon as TextUnderline,
  Unlink01Icon,
  UserAdd01Icon,
} from '@hugeicons/core-free-icons'
import { defineIcon } from './lib/icon'

/** Layers of a page (the theme editor's Sections tab). */
export const Layers = defineIcon(Stack, 'Layers', 'duotone')
/** Help, a question mark in a circle. */
export const HelpCircle = defineIcon(Question, 'HelpCircle', 'duotone')

/** Rich-text formatting controls (the theme editor's text menus). */
export const TextBold = defineIcon(TextB, 'TextBold')
export const TextItalicIcon = defineIcon(TextItalic, 'TextItalic')
export const TextUnderlineIcon = defineIcon(TextUnderline, 'TextUnderline')
export const TextStrikeIcon = defineIcon(TextStrikethrough, 'TextStrike')
export const ListBulleted = defineIcon(ListBullets, 'ListBulleted')
export const ListNumbered = defineIcon(ListNumbers, 'ListNumbered')
export const QuoteIcon = defineIcon(Quotes, 'QuoteIcon')
export const RuleIcon = defineIcon(Minus, 'RuleIcon')

/** The theme editor's full view: hide the panels to see the page alone, and back. */
export const FullViewIcon = defineIcon(CornersOut, 'FullView')
export const ExitFullViewIcon = defineIcon(CornersIn, 'ExitFullView')
/** Show or hide a side panel. */
export const SidebarToggleIcon = defineIcon(SidebarSimple, 'SidebarToggle')
/** A pointer: "click it". */
export const Cursor = defineIcon(PhCursor, 'Cursor')

/* Glyphs a few call sites use under their plain names. */
export const Circle = defineIcon(CircleIcon, 'Circle')
export const Flag = defineIcon(Flag02Icon, 'Flag')
export const Highlighter = defineIcon(HighlighterIcon, 'Highlighter')
export const Sparkle = defineIcon(SparklesIcon, 'Sparkle')

/** A window: "Open order" in a row menu (Figma Orders row menu). */
export const AppWindow = defineIcon(AppWindowIcon, 'AppWindow')

/* Action buttons: archive, pause / resume, invite, tag and unlink. */
export const Archive = defineIcon(Archive01Icon, 'Archive')
export const Pause = defineIcon(PauseIcon, 'Pause')
export const Play = defineIcon(PlayIcon, 'Play')
export const UserPlus = defineIcon(UserAdd01Icon, 'UserPlus')
export const Tag = defineIcon(Tag01Icon, 'Tag')
export const Unlink = defineIcon(Unlink01Icon, 'Unlink')

/** The world: Settings → Markets (selling to other countries). */
export const Earth = defineIcon(EarthIcon, 'Earth', 'duotone')

/** Keep a row in the sidebar, and take it out again (Apps, Sales channels). */
export const Pin = defineIcon(PinIcon, 'Pin')
export const PinOff = defineIcon(PinOffIcon, 'PinOff')

/** Markets (Shopify's market page): customize an inherited setting, currency, returns. */
export const CirclePlus = defineIcon(AddCircleIcon, 'CirclePlus')
export const Coins = defineIcon(Coins01Icon, 'Coins')
export const ReturnRequest = defineIcon(ReturnRequestIcon, 'ReturnRequest')
