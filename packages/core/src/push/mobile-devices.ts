/** SOURCE OF TRUTH: merchant app push addresses — WHAT: saves and removes a signed-in phone's Expo push token, reads and saves the Store tab's Order alerts / Sound / Only orders above switches (one `mobile_push` row per `mobile_session`), and lists which phones of given members want a new order of a given total / WHY: the app's settings belong to the phone, not the person, and the worker needs one query that already skips signed-out phones and switched-off alerts */
import { authSchema, type Db } from '@commerce/db'
import { and, eq, gt, inArray, isNotNull, isNull, ne, or, sql } from 'drizzle-orm'
import { z } from 'zod'

const { mobilePush, mobileSession } = authSchema

/** What the app sends from `Notifications.getExpoPushTokenAsync()`. */
export const ExpoPushTokenSchema = z
  .string()
  .trim()
  .max(200)
  .regex(/^(ExponentPushToken|ExpoPushToken)\[[A-Za-z0-9_-]+\]$/, 'Not an Expo push token')

export const MobilePushPlatformSchema = z.enum(['ios', 'android'])

/** The Store tab's switches, as the app reads and saves them. */
export const MobilePushSettingsSchema = z.object({
  alertsOn: z.boolean(),
  soundOn: z.boolean(),
  /** Shop-currency paise; null means every order. */
  minTotalPaise: z.number().int().min(0).max(2_000_000_000).nullable(),
})

export type MobilePushSettings = z.infer<typeof MobilePushSettingsSchema>

export const DEFAULT_MOBILE_PUSH_SETTINGS: MobilePushSettings = {
  alertsOn: true,
  soundOn: true,
  minTotalPaise: null,
}

/** One phone to push a new order to. */
export type MobilePushDevice = {
  sessionId: string
  userId: string
  token: string
  soundOn: boolean
}

/**
 * Saves this phone's push token. A token another session held (the same phone signed in again
 * without signing out first) moves here, so one phone never gets the same order twice.
 */
export async function registerMobilePushToken(
  db: Db,
  input: { sessionId: string; token: string; platform: 'ios' | 'android' },
  now: Date = new Date(),
): Promise<void> {
  await db.transaction(async (tx) => {
    await tx
      .update(mobilePush)
      .set({ expoPushToken: null, updatedAt: now })
      .where(
        and(eq(mobilePush.expoPushToken, input.token), ne(mobilePush.sessionId, input.sessionId)),
      )
    await tx
      .insert(mobilePush)
      .values({
        sessionId: input.sessionId,
        expoPushToken: input.token,
        platform: input.platform,
        createdAt: now,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: mobilePush.sessionId,
        set: { expoPushToken: input.token, platform: input.platform, updatedAt: now },
      })
  })
}

/** Forgets this phone's push token (notifications turned off in the phone's settings). */
export async function removeMobilePushToken(db: Db, sessionId: string): Promise<void> {
  await db
    .update(mobilePush)
    .set({ expoPushToken: null, updatedAt: new Date() })
    .where(eq(mobilePush.sessionId, sessionId))
}

/** Sign out: the phone's row goes, token and switches. */
export async function deleteMobilePush(db: Db, sessionId: string): Promise<void> {
  await db.delete(mobilePush).where(eq(mobilePush.sessionId, sessionId))
}

/** The phone's switches, or the defaults (all on, every order) before it saved any. */
export async function mobilePushSettingsOf(
  db: Db,
  sessionId: string,
): Promise<MobilePushSettings & { registered: boolean }> {
  const [row] = await db.select().from(mobilePush).where(eq(mobilePush.sessionId, sessionId))
  if (!row) return { ...DEFAULT_MOBILE_PUSH_SETTINGS, registered: false }
  return {
    alertsOn: row.alertsOn,
    soundOn: row.soundOn,
    minTotalPaise: row.minTotalPaise,
    registered: row.expoPushToken !== null,
  }
}

/** Saves the phone's switches; works before a token is registered. */
export async function saveMobilePushSettings(
  db: Db,
  sessionId: string,
  settings: MobilePushSettings,
  now: Date = new Date(),
): Promise<void> {
  const values = {
    alertsOn: settings.alertsOn,
    soundOn: settings.soundOn,
    minTotalPaise: settings.minTotalPaise,
    updatedAt: now,
  }
  await db
    .insert(mobilePush)
    .values({ sessionId, ...values, createdAt: now })
    .onConflictDoUpdate({ target: mobilePush.sessionId, set: values })
}

/**
 * The phones of these members that should hear about an order of `totalPaise`: signed in (not
 * revoked, not expired), a token registered, Order alerts on, and the order at or above the
 * phone's "Only orders above".
 */
export async function mobilePushDevicesFor(
  db: Db,
  userIds: string[],
  totalPaise: number,
  now: Date = new Date(),
): Promise<MobilePushDevice[]> {
  if (userIds.length === 0) return []
  const rows = await db
    .select({
      sessionId: mobilePush.sessionId,
      userId: mobileSession.userId,
      token: mobilePush.expoPushToken,
      soundOn: mobilePush.soundOn,
    })
    .from(mobilePush)
    .innerJoin(mobileSession, eq(mobileSession.id, mobilePush.sessionId))
    .where(
      and(
        inArray(mobileSession.userId, userIds),
        isNull(mobileSession.revokedAt),
        gt(mobileSession.expiresAt, now),
        isNotNull(mobilePush.expoPushToken),
        eq(mobilePush.alertsOn, true),
        or(isNull(mobilePush.minTotalPaise), sql`${mobilePush.minTotalPaise} <= ${totalPaise}`),
      ),
    )
  return rows.flatMap((r) => (r.token ? [{ ...r, token: r.token }] : []))
}

/** Drops tokens Expo says no longer reach a phone (`DeviceNotRegistered`: app removed). */
export async function dropMobilePushTokens(db: Db, tokens: string[]): Promise<void> {
  if (tokens.length === 0) return
  await db
    .update(mobilePush)
    .set({ expoPushToken: null, updatedAt: new Date() })
    .where(inArray(mobilePush.expoPushToken, tokens))
}
