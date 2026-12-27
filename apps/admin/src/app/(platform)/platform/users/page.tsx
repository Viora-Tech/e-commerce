import PlatformUsersView from '@/components/platform/platform-users-view'
import { platformContent } from '@/data/platform'
import { appRouter, call } from '@/lib/api'
import { getCopy } from '@/lib/copy-server'
import { platformCallOptions } from '@/lib/platform-access'
import { pageParam, textParam } from '@/lib/platform-params'

type UsersPageProps = { searchParams: Promise<Record<string, string | string[] | undefined>> }

/** Platform console → Users: every admin user, their stores and roles (staff only). */
export default async function PlatformUsersPage({ searchParams }: UsersPageProps) {
  const sp = await searchParams
  const q = textParam(sp.q)
  const list = await call(
    appRouter.platform.users.list,
    { search: q, page: pageParam(sp.page) },
    await platformCallOptions(),
  )
  return <PlatformUsersView list={list} copy={await getCopy(platformContent)} q={q} />
}
