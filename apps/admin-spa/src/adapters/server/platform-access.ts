/** `@/lib/platform-access` for the SPA: the same guard, asked through the browser client. */
import { notFound } from '@spa/adapters/next-navigation'
import { api } from '@/lib/api-client'
import { serverContext } from './api'

export async function requirePlatformStaff() {
  try {
    return await api.platform.whoami(undefined)
  } catch {
    notFound()
  }
}

export async function platformCallOptions() {
  await requirePlatformStaff()
  return { context: await serverContext() }
}
