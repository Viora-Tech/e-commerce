import Constants from 'expo-constants'

/** Where the admin's oRPC handler is mounted (apps/admin/src/app/api/rpc). */
export const RPC_PATH = '/api/rpc'

/** The admin dev server's port (`bun run dev` in apps/admin). */
const DEV_ADMIN_PORT = 3200

/**
 * The admin origin the app talks to: `extra.apiUrl` (EXPO_PUBLIC_API_URL) when set, else the
 * computer that serves the Metro bundle, on the admin's dev port. A phone on the same Wi-Fi
 * reaches that computer by its LAN address, which Expo already knows (`hostUri`).
 */
export function apiOrigin(): string {
  const configured = Constants.expoConfig?.extra?.apiUrl
  if (typeof configured === 'string' && configured.length > 0) return configured.replace(/\/$/, '')
  const host = Constants.expoConfig?.hostUri?.split(':')[0] ?? 'localhost'
  return `http://${host}:${DEV_ADMIN_PORT}`
}
