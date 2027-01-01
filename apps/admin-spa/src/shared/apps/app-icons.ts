/**
 * App icon names (a manifest's `admin.icon`, an app block's owner icon) to admin icons. Kept out
 * of `./registry` so client code that only needs an icon (the theme editor) does not bundle
 * every app's admin pages.
 */
import {
  BadgePercent,
  BarChart3,
  Bell,
  Blocks,
  CalendarIcon,
  CreditCard,
  Download,
  FileBarChart,
  FileText,
  Gift,
  Inbox,
  type LucideIcon,
  MessageSquare,
  Package,
  Puzzle,
  Search,
  Settings,
  ShoppingCart,
  SocialMedia,
  StarIcon,
  Store,
  Truck,
  Upload,
  Users,
  Workflow,
} from '@commerce/ui/icons'

/** Icon names a manifest may use, mapped to the admin icon set. */
const ICONS: Record<string, LucideIcon> = {
  BadgePercent,
  BarChart3,
  Bell,
  Blocks,
  Calendar: CalendarIcon,
  CreditCard,
  Download,
  FileBarChart,
  FileText,
  Gift,
  Inbox,
  MessageSquare,
  Package,
  Puzzle,
  Search,
  Settings,
  Share: SocialMedia,
  ShoppingCart,
  Star: StarIcon,
  Store,
  Truck,
  Upload,
  Users,
  Workflow,
}

export const appIcon = (name: string | null | undefined): LucideIcon =>
  (name ? ICONS[name] : undefined) ?? Puzzle
