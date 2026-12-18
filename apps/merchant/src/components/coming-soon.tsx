import type { LucideIcon } from 'lucide-react-native'
import { commonCopy } from '@/data/common'
import { commonHi } from '@/data/hi/common'
import { useCopy } from '@/lib/copy'
import EmptyCard from './empty-card'

type ComingSoonProps = { icon: LucideIcon; body: string }

/** The card a not-yet-built area shows, in the same style as the rest. */
export default function ComingSoon({ icon, body }: ComingSoonProps) {
  // Hooks
  const copy = useCopy(commonCopy, commonHi)

  return <EmptyCard icon={icon} title={copy.comingSoon} body={body} />
}
