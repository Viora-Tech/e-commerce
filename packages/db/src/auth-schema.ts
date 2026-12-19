import { boolean, index, integer, pgTable, text, timestamp, uniqueIndex } from 'drizzle-orm/pg-core'

/**
 * Better Auth tables for merchants (core + emailOTP + organization + passkey plugins).
 * Platform-level: no store_id, no RLS. Owned and written by Better Auth only.
 * Field names follow Better Auth's defaults so the Drizzle adapter maps them.
 */

export const user = pgTable('user', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  email: text('email').notNull().unique(),
  emailVerified: boolean('email_verified').notNull().default(false),
  image: text('image'),
  /** The member's own mobile, E.164 ("+919804682471"), for their WhatsApp alerts. Written by Account → Profile, not by Better Auth. */
  phone: text('phone'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
})

export const session = pgTable('session', {
  id: text('id').primaryKey(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  token: text('token').notNull().unique(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  ipAddress: text('ip_address'),
  userAgent: text('user_agent'),
  userId: text('user_id')
    .notNull()
    .references(() => user.id, { onDelete: 'cascade' }),
  activeOrganizationId: text('active_organization_id'),
  // Step-up auth (A5): when the member last re-verified (fresh OTP/passkey). The sensitive-action
  // guard treats a session as stale once `now - reauthenticatedAt` exceeds the step-up window.
  // Defaults to the session's own creation time (a fresh sign-in is itself a recent verification);
  // the re-auth endpoint bumps it to now() on each successful step-up.
  reauthenticatedAt: timestamp('reauthenticated_at', { withTimezone: true }).notNull().defaultNow(),
})

export const account = pgTable('account', {
  id: text('id').primaryKey(),
  accountId: text('account_id').notNull(),
  providerId: text('provider_id').notNull(),
  userId: text('user_id')
    .notNull()
    .references(() => user.id, { onDelete: 'cascade' }),
  accessToken: text('access_token'),
  refreshToken: text('refresh_token'),
  idToken: text('id_token'),
  accessTokenExpiresAt: timestamp('access_token_expires_at', { withTimezone: true }),
  refreshTokenExpiresAt: timestamp('refresh_token_expires_at', { withTimezone: true }),
  scope: text('scope'),
  password: text('password'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
})

export const verification = pgTable('verification', {
  id: text('id').primaryKey(),
  identifier: text('identifier').notNull(),
  value: text('value').notNull(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
})

export const organization = pgTable('organization', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  slug: text('slug').notNull().unique(),
  logo: text('logo'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  metadata: text('metadata'),
})

export const member = pgTable('member', {
  id: text('id').primaryKey(),
  organizationId: text('organization_id')
    .notNull()
    .references(() => organization.id, { onDelete: 'cascade' }),
  userId: text('user_id')
    .notNull()
    .references(() => user.id, { onDelete: 'cascade' }),
  role: text('role').notNull().default('member'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
})

export const invitation = pgTable('invitation', {
  id: text('id').primaryKey(),
  organizationId: text('organization_id')
    .notNull()
    .references(() => organization.id, { onDelete: 'cascade' }),
  email: text('email').notNull(),
  role: text('role'),
  status: text('status').notNull().default('pending'),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  inviterId: text('inviter_id')
    .notNull()
    .references(() => user.id, { onDelete: 'cascade' }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
})

/** Better Auth passkey plugin: a member's WebAuthn credentials (Account → Sign-in & security). */
export const passkey = pgTable(
  'passkey',
  {
    id: text('id').primaryKey(),
    /** The member's own label ("Work laptop"). */
    name: text('name'),
    publicKey: text('public_key').notNull(),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    credentialID: text('credential_id').notNull(),
    counter: integer('counter').notNull(),
    deviceType: text('device_type').notNull(),
    backedUp: boolean('backed_up').notNull(),
    transports: text('transports'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow(),
    /** Authenticator model id from registration; names the password manager in the list. */
    aaguid: text('aaguid'),
  },
  (t) => [
    index('passkey_user_id_idx').on(t.userId),
    index('passkey_credential_id_idx').on(t.credentialID),
  ],
)

/**
 * One row per merchant sign-in, written by the auth hook when a session is created; Account →
 * Sign-in & security lists the latest. Platform-level like the tables above (no store_id). The
 * IP is stored masked (last IPv4 octet, IPv6 after /48) and city/country only when the trusted
 * proxy (Cloudflare) sent them.
 */
export const memberSignIn = pgTable(
  'member_sign_in',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    /** The Better Auth session it opened; null once that session is gone. */
    sessionId: text('session_id'),
    /** `email_otp`, `passkey`, `google` or `other`. */
    method: text('method').notNull(),
    ipMasked: text('ip_masked'),
    userAgent: text('user_agent'),
    city: text('city'),
    country: text('country'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('member_sign_in_user_created').on(t.userId, t.createdAt),
    index('member_sign_in_session').on(t.sessionId),
  ],
)

/**
 * The merchant mobile app's sign-ins (token login, not cookies). One row per signed-in phone:
 * the current access token's hash, the store it works in, and when it was last used. Signing
 * out, or a refresh token used twice, sets `revoked_at` and clears the access hash. Platform-
 * level like the tables above (no store_id, no RLS); only hashes are stored.
 */
export const mobileSession = pgTable(
  'mobile_session',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    /** What the app says it is ("Asha's iPhone"), shown in device lists. */
    deviceName: text('device_name'),
    /** The store the app works in, like `session.active_organization_id`. */
    activeOrganizationId: text('active_organization_id').references(() => organization.id, {
      onDelete: 'set null',
    }),
    /** SHA-256 (hex) of the live access token; null once revoked. */
    accessTokenHash: text('access_token_hash'),
    accessExpiresAt: timestamp('access_expires_at', { withTimezone: true }),
    /** When the newest refresh token runs out; each refresh moves it on. */
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    lastUsedAt: timestamp('last_used_at', { withTimezone: true }).notNull().defaultNow(),
    /** Step-up (A5) for the app, like `session.reauthenticated_at`. */
    reauthenticatedAt: timestamp('reauthenticated_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    /** `sign_out`, `refresh_reused` or `signed_out_everywhere`. */
    revokedReason: text('revoked_reason'),
  },
  (t) => [
    uniqueIndex('mobile_session_access_hash').on(t.accessTokenHash),
    index('mobile_session_user').on(t.userId),
  ],
)

/**
 * Every refresh token a mobile session was given (its "family"). Only the newest unused one
 * works; presenting a used one again means it was copied, so the whole session is revoked.
 */
export const mobileRefreshToken = pgTable(
  'mobile_refresh_token',
  {
    /** SHA-256 (hex) of the token. */
    tokenHash: text('token_hash').primaryKey(),
    sessionId: text('session_id')
      .notNull()
      .references(() => mobileSession.id, { onDelete: 'cascade' }),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    usedAt: timestamp('used_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('mobile_refresh_token_session').on(t.sessionId)],
)

/**
 * The merchant app's "new order" push, one row per signed-in phone (`mobile_session`): its Expo
 * push token and the Store tab's switches (Order alerts, Sound, Only orders above). The row is
 * made when the app saves its settings or registers a token, and goes with the session (sign
 * out deletes it; a revoked or expired session is skipped when sending). Platform-level like
 * `mobile_session`: a phone signs in as a person, not as a store, so no store_id and no RLS; the
 * worker picks the store's members first and only then reads their phones here.
 */
export const mobilePush = pgTable(
  'mobile_push',
  {
    sessionId: text('session_id')
      .primaryKey()
      .references(() => mobileSession.id, { onDelete: 'cascade' }),
    /** `ExponentPushToken[…]`; null until the phone allows notifications. */
    expoPushToken: text('expo_push_token'),
    /** `ios` or `android`. */
    platform: text('platform'),
    /** Store tab › Order alerts. */
    alertsOn: boolean('alerts_on').notNull().default(true),
    /** Store tab › Sound: the coin sound, or a silent notification. */
    soundOn: boolean('sound_on').notNull().default(true),
    /** Store tab › Only orders above: shop-currency paise; null means every order. */
    minTotalPaise: integer('min_total_paise'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('mobile_push_token').on(t.expoPushToken)],
)
