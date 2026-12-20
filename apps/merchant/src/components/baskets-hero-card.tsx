import { Undo2 } from 'lucide-react-native'
import { Text, View } from 'react-native'
import { unfinishedHi } from '@/data/hi/unfinished'
import { unfinishedCopy } from '@/data/unfinished'
import { type BasketDays, useBasketStats } from '@/hooks/use-unfinished'
import { errorMessage } from '@/lib/auth-api'
import { fill, useCopy } from '@/lib/copy'
import { count, money } from '@/lib/format'
import AnimatedNumber from './animated-number'
import ErrorCard from './error-card'
import IconTile from './icon-tile'
import SkeletonBlock from './skeleton-block'
import StatStrip from './stat-strip'
import StatusChip from './status-chip'
import TrayCard from './tray-card'

type BasketsHeroCardProps = { days: BasketDays }

/** The top of Unfinished (Figma V2): the money still in baskets, and how many came back. */
export default function BasketsHeroCard({ days }: BasketsHeroCardProps) {
  // Hooks
  const copy = useCopy(unfinishedCopy, unfinishedHi)
  const stats = useBasketStats(days)

  // Early returns
  if (stats.isError) {
    return <ErrorCard message={errorMessage(stats.error)} onRetry={() => stats.refetch()} />
  }

  // Render logic
  const { hero } = copy
  const s = stats.data
  const strip = s ? (
    <StatStrip
      stats={[
        { key: 'left', value: count(s.carts), label: hero.left },
        { key: 'reminded', value: count(s.remindersSent), label: hero.reminded },
        { key: 'rate', value: `${Math.round(s.recoveryRate * 100)}%`, label: hero.rate },
      ]}
    />
  ) : undefined

  return (
    <TrayCard
      inset="hero"
      gapClass="gap-2"
      edge={days === 7 ? copy.window.week : copy.window.month}
      strip={strip}
    >
      <View className="flex-row items-center gap-3 pt-1">
        <IconTile icon={Undo2} tone="raised" />
        <Text numberOfLines={1} className="min-w-0 flex-1 font-body-medium text-body text-muted">
          {hero.title}
        </Text>
        {s && s.recovered > 0 ? (
          <StatusChip tone="ok" label={fill(hero.wonBack, { n: count(s.recovered) })} />
        ) : null}
      </View>
      {s ? (
        <AnimatedNumber
          value={s.valuePaise}
          format={money}
          numberOfLines={1}
          adjustsFontSizeToFit
          className="font-body-semibold text-hero tracking-hero text-ink"
        />
      ) : (
        <SkeletonBlock className="my-2.5 h-10 w-3/5 rounded-tile" />
      )}
    </TrayCard>
  )
}
