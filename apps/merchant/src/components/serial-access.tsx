import { Lock } from 'lucide-react-native'
import { serialsHi } from '@/data/hi/serials'
import { serialsCopy } from '@/data/serials'
import { useMember } from '@/hooks/use-member'
import { errorMessage } from '@/lib/auth-api'
import { useCopy } from '@/lib/copy'
import EmptyCard from './empty-card'
import ErrorCard from './error-card'
import SkeletonRows from './skeleton-rows'

type SerialAccessProps = {
  /** The page changes stock; otherwise it only reads. */
  write?: boolean
}

/** Shown instead of a page this member may not use: loading, not reachable, or no permission. */
export default function SerialAccess({ write = false }: SerialAccessProps) {
  // Hooks
  const copy = useCopy(serialsCopy, serialsHi)
  const member = useMember()

  // Early returns
  if (member.isError) {
    return <ErrorCard message={errorMessage(member.error)} onRetry={() => member.refetch()} />
  }
  if (member.isPending) return <SkeletonRows rows={2} />

  return (
    <EmptyCard
      icon={Lock}
      title={write ? copy.noWrite : copy.noAccess}
      body={write ? copy.noWriteBody : copy.noAccessBody}
    />
  )
}
