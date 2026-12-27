/** SOURCE OF TRUTH: a store's sending channels — WHAT: its enabled apps plus the platform email sender / WHY: every send path picks From and Reply-To the same way */
import { type StoreTx, senderEmail, store } from '@commerce/db'
import type { NotificationChannel, NotificationRegistry } from '@commerce/notifications'
import { eq } from 'drizzle-orm'
import { withSuppressionGuard } from '../email-suppression/guard'
import { activeSuppressions } from '../email-suppression/service'
import { storeEmailBrand, withEmailBrand } from '../notifications/email-brand'
import { savedTemplateDesign, withEmailDesigns } from '../notifications/email-template-design'
import { parseNotificationSettings, resolveNotificationChannels } from '../notifications/settings'
import { LogNotificationChannel } from '../providers/log-channel'
import { type ChosenSender, chooseSender } from './client'
import { getPlatformEmail, type PlatformEmail } from './platform'

export type StoreChannelDeps = {
  registry: NotificationRegistry
  settingsSecret: string
  previousSecrets?: string[] | undefined
  /** The platform account; defaults to the one built from env. Tests pass their own. */
  platform?: PlatformEmail | undefined
  /**
   * Runs a store query in a fresh store transaction. The store's look and saved email designs
   * load on the first send; a caller that sends after `tx` has closed (restock alerts) passes
   * this, or those loads run on a finished transaction and hang (#1910). Without it they use `tx`.
   */
  inStore?: (<T>(fn: (tx: StoreTx) => Promise<T>) => Promise<T>) | undefined
}

/** Tests pass their own channels; only a real development run gets the log fallback. */
const devFallback = () => !['production', 'test'].includes(process.env.NODE_ENV ?? '')

/** A channel that can carry the store's tag on its sends (Amazon SES: `SesChannel.forStore`). */
type StoreTaggable = NotificationChannel & { forStore: (storeId: string) => NotificationChannel }
const taggable = (c: NotificationChannel): c is StoreTaggable =>
  typeof (c as Partial<StoreTaggable>).forStore === 'function'

/** A store's own email app (Amazon SES) wins; the dev log channel does not count. */
const ownsEmail = (channels: NotificationChannel[]) =>
  channels.some((c) => c.requires === 'email' && c.id !== 'log')

/** Who the platform sender would send as for this store right now. */
async function platformSenderFor(
  tx: StoreTx,
  storeId: string,
  platform: { fromEmail: string; fromName: string },
): Promise<ChosenSender> {
  const [s] = await tx
    .select({ name: store.name, contactEmail: store.contactEmail })
    .from(store)
    .where(eq(store.id, storeId))
  const [row] = await tx.select().from(senderEmail)
  return chooseSender({
    storeName: s?.name ?? '',
    sender: row ?? null,
    platform,
    contactEmail: s?.contactEmail,
  })
}

/**
 * Every channel a store sends through: the apps it enabled (decrypted from its
 * settings), plus the platform email sender when the store has no email app of
 * its own. The platform sender uses the store's verified address as From, or
 * the platform's address with Reply-To set to the store until it is verified.
 */
export async function storeNotificationChannels(
  tx: StoreTx,
  storeId: string,
  deps: StoreChannelDeps,
): Promise<NotificationChannel[]> {
  const [s] = await tx
    .select({ notifications: store.notifications })
    .from(store)
    .where(eq(store.id, storeId))
  const resolved = resolveNotificationChannels(
    deps.registry,
    parseNotificationSettings(s?.notifications),
    deps.settingsSecret,
    deps.previousSecrets,
  )
  // The store's own SES tags each send with the store, so its bounces reach this store's list.
  const channels = resolved.channels.map((c) => (taggable(c) ? c.forStore(storeId) : c))
  // Addresses that bounced or complained are skipped on every email channel (core
  // `email-suppression`). Loaded now, not at send time: marketing sends after the transaction.
  const suppressed = await activeSuppressions(tx)
  // Every email this store sends carries its own logo, colour and contact (loaded on first send),
  // and the store's saved design for that email when it has one (Edit design).
  const atSend = <T>(fn: (t: StoreTx) => Promise<T>) => (deps.inStore ? deps.inStore(fn) : fn(tx))
  const branded = (list: NotificationChannel[]) =>
    withSuppressionGuard(
      withEmailDesigns(
        withEmailBrand(list, () => atSend((t) => storeEmailBrand(t, storeId))),
        (template) => atSend((t) => savedTemplateDesign(t, storeId, template)),
      ),
      suppressed,
    )
  const transport = (deps.platform ?? getPlatformEmail()).transport
  // Development without the platform account: print emails to the worker log rather than
  // refusing every send ("enable an email channel"), so hand-sent messages can be tried locally.
  if (!transport && !channels.some((c) => c.requires === 'email') && devFallback()) {
    return branded([...channels, new LogNotificationChannel()])
  }
  if (!transport || ownsEmail(channels)) return branded(channels)
  return branded([
    ...channels,
    transport.channel(await platformSenderFor(tx, storeId, transport), { storeId }),
  ])
}
