import {
  activateGateway,
  activeGatewaysOf,
  type CaptureMode,
  type CheckoutMethod,
  captureModeFor,
  checkoutMethodsOf,
  checkoutTestMode,
  cleanRouting,
  DEFAULT_CHECKOUT_METHODS,
  deactivateGateway,
  decryptPaymentSettings,
  enabledForGateways,
  enabledForMethods,
  GATEWAY_PROVIDER_IDS,
  type GatewaySupports,
  gatewayKeySets,
  isGatewayInactive,
  isGatewayProvider,
  isMaskedSecret,
  keySetMode,
  type ManualRowId,
  manualRowOn,
  manualRowReady,
  ONLINE_METHOD_IDS,
  type OnlineMethodId,
  onlineMethodsOn,
  type PaymentMethodRule,
  type PaymentMode,
  type PaymentRegistry,
  type PaymentSettings,
  parsePaymentSettings,
  routeMethods,
  supportsManualCapture,
  switchKeySet,
  withKeySet,
} from '@commerce/core'
import { getRegistries } from '@commerce/core/registries'
import type { StoreTx } from '@commerce/db'
import { payment, paymentEvent, store } from '@commerce/db'
import type { ConnectionTestResult } from '@commerce/payments'
import { RAZORPAY_WEBHOOK_EVENTS } from '@commerce/payments-razorpay'
import { ORPCError } from '@orpc/server'
import { and, desc, eq, inArray } from 'drizzle-orm'
import {
  availableProviders,
  prepareProviderSettings,
  presentProviderSettings,
} from './provider-settings'
import { latestRazorpayWebsiteBlock, razorpayWebsites } from './razorpay-websites.service'
import { updateStorePayments } from './store.service'

/** What the setup service needs from the host, so tests pass their own. */
export type PaymentsEnv = {
  secret: string
  previousSecrets: string[]
  /** Public worker URL, where gateways post payment updates. */
  workerUrl: string
  /** STOREFRONT_URL: the fallback when the store has no live primary domain. */
  storefrontUrl: string
  /** True when RAZORPAY_OAUTH_CLIENT_ID and _SECRET are set. */
  razorpayOAuth: boolean
}

/** A payment went through recently but no gateway update arrived for this long after it. */
const WEBHOOK_GRACE_MS = 15 * 60_000
const WEBHOOK_LOOKBACK_MS = 14 * 24 * 60 * 60_000

type PaymentProblem =
  /** Payments are captured but the gateway's updates (webhook) never reach us. */
  | { code: 'webhook_silent'; fix: 'reregister' | 'dashboard' }
  /** The "Connect Razorpay" access could not be renewed; the merchant reconnects. */
  | { code: 'reconnect' }
  /** Keys missing or malformed. */
  | { code: 'config_invalid'; detail: string }
  /** Every online method is off, so the gateway is connected but unused. */
  | { code: 'no_online_methods' }

type GatewayStatus = {
  id: string
  label: string
  mode: 'test' | 'live' | null
  via: 'oauth' | 'keys'
  lastPayment: { amountPaise: number; at: string } | null
  lastUpdateAt: string | null
  problems: PaymentProblem[]
}

type GatewayApp = {
  /** Plugin id, which is also the gateway's provider id. */
  id: string
  name: string
  installed: boolean
  connected: boolean
  methods: string[]
  /** Saved keys exist, in either mode. */
  configured: boolean
  /** The Active/Inactive switch is off: out of checkout, keys kept. */
  inactive: boolean
  /** The key set checkout uses; null before any keys are saved. */
  mode: PaymentMode | null
  /** Which of the two key sets are saved. */
  keys: Record<PaymentMode, boolean>
}

/** Gateways whose key set says test or live in a `mode` field (not in the key itself). */
const MODE_FIELD_GATEWAYS: ReadonlySet<string> = new Set([
  'cashfree',
  'decentro',
  'snapmint',
  'velocity',
])

export const webhookUrlFor = (workerUrl: string, providerId: string, storeId: string) =>
  `${workerUrl.replace(/\/$/, '')}/webhooks/payments/${providerId}/${storeId}`

export async function loadSettings(tx: StoreTx, storeId: string): Promise<PaymentSettings> {
  const [s] = await tx.select({ payments: store.payments }).from(store).where(eq(store.id, storeId))
  return parsePaymentSettings(s?.payments)
}

/** Payment gateways this deployment ships (Connection apps in the payments category). */
function gatewayApps(installed: Set<string>, settings: PaymentSettings): GatewayApp[] {
  const { enabled } = settings
  return getRegistries()
    .summaries()
    .filter((p) => p.kind === 'connection' && p.category === 'payments')
    .map((p) => {
      // A UPI-only app (Decentro) has no main gateway; its one method is the app.
      const main =
        p.provides.payments.find((f) => isGatewayProvider(f.id)) ?? p.provides.payments[0]
      const isInstalled = installed.has(p.id)
      const mainId = main?.id ?? p.id
      const sets = gatewayKeySets(settings.providers, mainId)
      return {
        id: p.id,
        name: p.name,
        installed: isInstalled,
        connected: isInstalled && !!main && enabled.includes(main.id),
        methods: [...(getRegistries().payments.get(main?.id ?? '')?.methods ?? [])],
        configured: !!sets.test || !!sets.live,
        inactive: isGatewayInactive(settings, mainId),
        mode: sets.active,
        keys: { test: !!sets.test, live: !!sets.live },
      }
    })
}

async function gatewayStatus(
  tx: StoreTx,
  registry: PaymentRegistry,
  settings: PaymentSettings,
  decrypted: PaymentSettings,
  id: string,
  methods: CheckoutMethod[],
  now: Date,
): Promise<GatewayStatus> {
  const cfg = decrypted.providers[id]
  const via = cfg?.accessToken ? 'oauth' : 'keys'
  const problems: PaymentProblem[] = []
  const built = registry.create(id, registry.configFor(id, decrypted.providers))
  if (!built.ok) problems.push({ code: 'config_invalid', detail: built.errors.join(', ') })
  const expires = cfg?.accessExpiresAt ? Date.parse(cfg.accessExpiresAt) : Number.NaN
  if (via === 'oauth' && Number.isFinite(expires) && expires < now.getTime()) {
    problems.push({ code: 'reconnect' })
  }
  if (settings.methods?.length && onlineMethodsOn(methods).length === 0) {
    problems.push({ code: 'no_online_methods' })
  }

  // Methods that run on this gateway's account and share its webhook (Razorpay UPI QR).
  const family = registry.ids().filter((x) => x === id || registry.get(x)?.credentialsFrom === id)
  const [last] = await tx
    .select({ amountPaise: payment.amountPaise, at: payment.createdAt })
    .from(payment)
    .where(
      and(inArray(payment.provider, family), inArray(payment.status, ['captured', 'refunded'])),
    )
    .orderBy(desc(payment.createdAt))
    .limit(1)
  const [update] = await tx
    .select({ at: paymentEvent.receivedAt })
    .from(paymentEvent)
    .where(eq(paymentEvent.provider, id))
    .orderBy(desc(paymentEvent.receivedAt))
    .limit(1)

  // A captured payment the gateway never told us about (it was confirmed from
  // the browser or by asking the gateway) means its updates aren't arriving.
  if (last) {
    const age = now.getTime() - last.at.getTime()
    const silent = !update || update.at.getTime() < last.at.getTime()
    if (silent && age > WEBHOOK_GRACE_MS && age < WEBHOOK_LOOKBACK_MS) {
      problems.push({ code: 'webhook_silent', fix: via === 'oauth' ? 'reregister' : 'dashboard' })
    }
  }

  return {
    id,
    label: registry.get(id)?.label ?? id,
    mode: gatewayKeySets(decrypted.providers, id).active,
    via,
    lastPayment: last ? { amountPaise: last.amountPaise, at: last.at.toISOString() } : null,
    lastUpdateAt: update ? update.at.toISOString() : null,
    problems,
  }
}

/** The online methods each gateway can take, from its app's factory. */
const supportsOf =
  (registry: PaymentRegistry): GatewaySupports =>
  (id) =>
    registry.get(id)?.methods

/** A gateway with saved keys and its app installed: it can be switched on at checkout. */
const usableGateway = (registry: PaymentRegistry, s: PaymentSettings) => (id: string) =>
  !!registry.get(id) && gatewayKeySets(s.providers, id).active !== null

/** The gateway and the methods that run on its keys (Razorpay and Razorpay UPI QR). */
const gatewayFamily = (registry: PaymentRegistry, id: string) =>
  registry.ids().filter((x) => x === id || registry.get(x)?.credentialsFrom === id)

/** Connected gateways for the "Active providers" card: active ones in fallback order, then the rest. */
function routingGateways(settings: PaymentSettings, registry: PaymentRegistry) {
  const active = activeGatewaysOf(settings)
  const usable = usableGateway(registry, settings)
  const rest = GATEWAY_PROVIDER_IDS.filter((id) => usable(id) && !active.includes(id))
  return [
    ...active.map((id) => ({ id, label: registry.get(id)?.label ?? id, active: true })),
    ...rest.map((id) => ({ id, label: registry.get(id)?.label ?? id, active: false })),
  ]
}

/**
 * Everything Settings → Payments shows: saved settings (secrets masked), the
 * method row, the main gateway's health, the gateway apps on offer, and
 * whether the store can take payments at all.
 */
export async function paymentsSetup(
  tx: StoreTx,
  storeId: string,
  registry: PaymentRegistry,
  installedApps: string[],
  env: PaymentsEnv,
  now: Date = new Date(),
) {
  const settings = await loadSettings(tx, storeId)
  const decrypted = decryptPaymentSettings(settings, env.secret, env.previousSecrets)
  const methods = checkoutMethodsOf(settings)
  const primaryId =
    settings.enabled.find(isGatewayProvider) ??
    GATEWAY_PROVIDER_IDS.find(
      (id) => registry.get(id) && Object.values(decrypted.providers[id] ?? {}).some(Boolean),
    ) ??
    null
  const primary = primaryId
    ? await gatewayStatus(tx, registry, settings, decrypted, primaryId, methods, now)
    : null
  const gatewayOn = !!primaryId && settings.enabled.includes(primaryId)
  const online = gatewayOn && onlineMethodsOn(methods).length > 0
  const offline = settings.enabled.some((id) => id === 'cod' || id === 'manual')
  const gateways = gatewayApps(new Set(installedApps), settings)
  const manual = decrypted.providers.manual ?? {}
  const manualOn = settings.enabled.includes('manual')
  const manualRow = (id: ManualRowId) => {
    const ready = manualRowReady(id, manual)
    return {
      ready,
      on: manualOn && ready && manualRowOn(settings.manualRows, id),
      note: settings.manualRows?.[id]?.note ?? '',
    }
  }
  const supports = supportsOf(registry)
  const route = routeMethods(settings, supports)
  return {
    settings: presentProviderSettings(settings, env.secret, registry, env.previousSecrets),
    available: availableProviders(registry),
    methods,
    primary,
    gateways,
    /** A gateway on at checkout runs on test keys: its payments are not real. */
    testMode: gateways.some((g) => g.connected && g.mode === 'test'),
    canTakePayments: online || offline,
    canTakeOnline: online,
    /**
     * The manual methods as their own rows (Shopify's "Manual payment methods": UPI ID, Bank
     * deposit): each is live when manual payments are on and its details are filled (audit #149).
     */
    manualMethods: {
      upi: manualRow('upi'),
      bank: manualRow('bank'),
      /** The details both rows edit (UPI ID, payee, bank account); none of them is secret. */
      details: {
        upiId: manual.upiId ?? '',
        payeeName: manual.payeeName ?? '',
        bankName: manual.bankName ?? '',
        accountName: manual.accountName ?? '',
        accountNumber: manual.accountNumber ?? '',
        ifsc: manual.ifsc ?? '',
      },
      /** The fee or discount for paying this way, shared by both rows. */
      adjustment: settings.adjustments.manual ?? null,
      cod: settings.enabled.includes('cod'),
    },
    /** "Bank transfer abroad" (Markets): the store's accounts in other currencies. */
    intlBank: settings.intlBank ?? { on: false, accounts: [] },
    /**
     * Several gateways at once (audit #148/#150): the connected ones in fallback order with
     * their on/off, and which one takes each online method now.
     */
    routing: {
      saved: !!settings.routing,
      gateways: routingGateways(settings, registry),
      methods: Object.fromEntries(ONLINE_METHOD_IDS.map((m) => [m, route[m]])) as Record<
        OnlineMethodId,
        string | null
      >,
      supports: Object.fromEntries(
        GATEWAY_PROVIDER_IDS.map((id) => [id, [...(supports(id) ?? ONLINE_METHOD_IDS)]]),
      ) as Record<string, string[]>,
    },
    /** "Payment rules" (#150): rules that hide a way to pay, and the ways a rule can hide. */
    methodRules: settings.methodRules ?? [],
    ruleMethods: [...settings.enabled],
    /** "Payment capture" (#150): each gateway's mode, and whether it can capture by hand. */
    capture: Object.fromEntries(
      GATEWAY_PROVIDER_IDS.map((id) => [
        id,
        { mode: captureModeFor(settings, id), manualSupported: supportsManualCapture(id) },
      ]),
    ) as Record<string, { mode: CaptureMode; manualSupported: boolean }>,
    showSetup: !gatewayOn && !settings.setupSkippedAt,
    razorpayOAuth: env.razorpayOAuth,
    webhookUrls: Object.fromEntries(
      GATEWAY_PROVIDER_IDS.map((id) => [id, webhookUrlFor(env.workerUrl, id, storeId)]),
    ) as Record<string, string>,
    /** The events to tick on a webhook added by hand in Razorpay's dashboard. */
    razorpayWebhookEvents: [...RAZORPAY_WEBHOOK_EVENTS],
    /** Addresses to list under "Website and app details" in Razorpay; others are blocked. */
    razorpayWebsites: await razorpayWebsites(tx, storeId),
    /** A Razorpay payment refused in the last 7 days because its website isn't listed there. */
    razorpayWebsiteBlock: await latestRazorpayWebsiteBlock(tx, storeId, now),
  }
}

/** A gateway at checkout runs on its test keys: what the admin-wide "Test mode" banner shows. */
export async function paymentsTestMode(tx: StoreTx, storeId: string): Promise<boolean> {
  return checkoutTestMode(await loadSettings(tx, storeId))
}

/** True once the store has saved payment settings; before that every value is a default. */
async function paymentsEverSaved(tx: StoreTx, storeId: string): Promise<boolean> {
  const [s] = await tx.select({ payments: store.payments }).from(store).where(eq(store.id, storeId))
  const raw = s?.payments
  return !!raw && typeof raw === 'object' && Array.isArray((raw as { enabled?: unknown }).enabled)
}

/** Read, change and save the settings blob the way the admin form does: validated and encrypted. */
export async function writeSettings(
  tx: StoreTx,
  storeId: string,
  registry: PaymentRegistry,
  env: Pick<PaymentsEnv, 'secret' | 'previousSecrets'>,
  change: (masked: PaymentSettings) => PaymentSettings,
) {
  const current = await loadSettings(tx, storeId)
  const masked = presentProviderSettings(current, env.secret, registry, env.previousSecrets)
  const next = prepareProviderSettings(
    change(masked),
    current,
    registry,
    env.secret,
    'payment provider',
  )
  await updateStorePayments(tx, storeId, next)
  return next
}

/** Turn methods on or off and reorder them; checkout follows the new order. */
export function savePaymentMethods(
  tx: StoreTx,
  storeId: string,
  registry: PaymentRegistry,
  env: Pick<PaymentsEnv, 'secret' | 'previousSecrets'>,
  methods: CheckoutMethod[],
) {
  return writeSettings(tx, storeId, registry, env, (s) => {
    // A gateway the merchant switched off stays off when methods are saved.
    const usable = (id: string) => !!registry.get(id) && !isGatewayInactive(s, id)
    const gateway =
      s.enabled.find(isGatewayProvider) ??
      GATEWAY_PROVIDER_IDS.find((id) => usable(id) && s.providers[id]?.keyId) ??
      GATEWAY_PROVIDER_IDS.find((id) => usable(id) && s.providers[id]?.appId) ??
      null
    const full = checkoutMethodsOf({ ...s, methods })
    // Several gateways on: every routed gateway follows the online methods.
    if (s.routing) {
      const gateways = s.routing.order.filter(usable)
      return { ...s, methods: full, enabled: enabledForGateways(s.enabled, full, gateways) }
    }
    return { ...s, methods: full, enabled: enabledForMethods(s.enabled, full, gateway) }
  })
}

/**
 * Save the "Active providers" and "Route methods" cards (audit #148/#150): which connected
 * gateways are on at checkout and in what fallback order, and which one takes each online
 * method. A gateway left out is switched off with its keys kept, as its Active switch does.
 */
export function savePaymentRouting(
  tx: StoreTx,
  storeId: string,
  registry: PaymentRegistry,
  env: Pick<PaymentsEnv, 'secret' | 'previousSecrets'>,
  input: { order: string[]; methods: Partial<Record<string, string>> },
) {
  return writeSettings(tx, storeId, registry, env, (s) => {
    const usable = usableGateway(registry, s)
    const routing = cleanRouting(input, usable, supportsOf(registry))
    const inactive = { ...(s.inactive ?? {}) }
    let enabled = [...s.enabled]
    for (const id of GATEWAY_PROVIDER_IDS) {
      if (!usable(id)) continue
      const family = gatewayFamily(registry, id)
      if (routing.order.includes(id)) {
        // Back on: the methods that ran on its keys (Razorpay UPI QR) come back too.
        const restore = inactive[id] ?? []
        delete inactive[id]
        enabled.push(...restore.filter((x) => !isGatewayProvider(x) && !enabled.includes(x)))
      } else if (enabled.includes(id) || !inactive[id]) {
        const wasOn = enabled.filter((x) => family.includes(x))
        inactive[id] = wasOn.length ? wasOn : [id]
        enabled = enabled.filter((x) => !family.includes(x))
      }
    }
    return {
      ...s,
      routing,
      inactive,
      enabled: enabledForGateways(enabled, checkoutMethodsOf(s), routing.order),
    }
  })
}

/** "Payment rules" (#150): the whole list, replacing what was saved. */
export function savePaymentMethodRules(
  tx: StoreTx,
  storeId: string,
  registry: PaymentRegistry,
  env: Pick<PaymentsEnv, 'secret' | 'previousSecrets'>,
  rules: PaymentMethodRule[],
) {
  return writeSettings(tx, storeId, registry, env, (s) => ({ ...s, methodRules: rules }))
}

/** "Payment capture" (#150): one gateway's mode; manual only where the gateway can do it. */
export function savePaymentCapture(
  tx: StoreTx,
  storeId: string,
  registry: PaymentRegistry,
  env: Pick<PaymentsEnv, 'secret' | 'previousSecrets'>,
  input: { gatewayId: string; mode: CaptureMode },
) {
  return writeSettings(tx, storeId, registry, env, (s) => {
    const capture = { ...(s.capture ?? {}) }
    if (input.mode === 'manual' && supportsManualCapture(input.gatewayId)) {
      capture[input.gatewayId] = 'manual'
    } else delete capture[input.gatewayId]
    return { ...s, capture }
  })
}

/**
 * Save one of a gateway's two key sets (test or live). When it is the set
 * checkout uses, or the gateway has none yet, the gateway becomes the main way
 * to get paid: it replaces any other gateway at checkout (whose keys are kept,
 * for switching back), and first connection also saves the default method row.
 * A set for the other mode is only stored; the Live/Test switch puts it to use.
 */
export async function connectPaymentGateway(
  tx: StoreTx,
  storeId: string,
  registry: PaymentRegistry,
  env: Pick<PaymentsEnv, 'secret' | 'previousSecrets' | 'workerUrl'>,
  providerId: string,
  fields: Record<string, string>,
  mode?: PaymentMode,
) {
  // COD starts off for a shop that never saved payment settings (its "on" is only
  // the schema default); a shop that saved its own choice keeps it.
  const everSaved = await paymentsEverSaved(tx, storeId)
  return writeSettings(tx, storeId, registry, env, (s) => {
    const methods = checkoutMethodsOf(
      s.methods?.length
        ? s
        : {
            ...s,
            methods: DEFAULT_CHECKOUT_METHODS.map((m) =>
              m.id === 'cod' ? { ...m, on: everSaved && s.enabled.includes('cod') } : m,
            ),
          },
    )
    const slot = mode ?? keySetMode(fields) ?? 'live'
    const saved = { ...(gatewayKeySets(s.providers, providerId)[slot] ?? {}), ...fields }
    // Cashfree, Decentro, Snapmint and Velocity pick their sandbox or live host from `mode`.
    if (MODE_FIELD_GATEWAYS.has(providerId)) saved.mode = slot
    const detected = keySetMode(saved)
    if (detected && detected !== slot) {
      // A `rzp_test_` key pasted under Live, or the other way round.
      throw new ORPCError('BAD_REQUEST', {
        message:
          slot === 'live'
            ? 'These are test keys. Paste your live keys here.'
            : 'These are live keys. Paste your test keys here.',
      })
    }
    // Cashfree takes its update URL per order, so nothing is set up by hand.
    if (providerId === 'cashfree')
      saved.notifyUrl = webhookUrlFor(env.workerUrl, providerId, storeId)
    const { providers, inUse } = withKeySet(s.providers, providerId, slot, saved)
    if (!inUse) return { ...s, providers }
    return activateGateway({ ...s, methods, providers }, providerId, methods)
  })
}

/**
 * The Live ⇄ Test switch on a gateway's card. The waiting key set becomes the
 * one checkout uses and the other waits; nothing is deleted. Going live first
 * proves the live keys work with the gateway's own read-only check.
 */
export async function switchPaymentMode(
  tx: StoreTx,
  storeId: string,
  registry: PaymentRegistry,
  env: Pick<PaymentsEnv, 'secret' | 'previousSecrets'>,
  providerId: string,
  to: PaymentMode,
): Promise<ConnectionTestResult & { code?: 'no_keys' | 'check_failed' }> {
  const current = await loadSettings(tx, storeId)
  const decrypted = decryptPaymentSettings(current, env.secret, env.previousSecrets)
  const incoming = gatewayKeySets(decrypted.providers, providerId)[to]
  if (!incoming) {
    return { ok: false, code: 'no_keys', message: `Add your ${to} keys first.` }
  }
  if (to === 'live') {
    const built = registry.create(providerId, {
      ...registry.configFor(providerId, decrypted.providers),
      ...incoming,
    })
    if (!built.ok) {
      return { ok: false, code: 'check_failed', message: `Fill in: ${built.errors.join(', ')}` }
    }
    const check = await built.provider.testConnection?.()
    if (check && !check.ok) return { ...check, code: 'check_failed' }
  }
  // Swapped on the stored (encrypted) blob: the masked form would let one set's
  // "unchanged" secrets be filled from the other set.
  const swapped = switchKeySet(current.providers, providerId, to)
  if (!swapped.ok) return { ok: false, code: 'no_keys', message: `Add your ${to} keys first.` }
  await updateStorePayments(tx, storeId, { ...current, providers: swapped.providers })
  return { ok: true, message: to === 'live' ? 'Live: payments are real.' : 'Test mode is on.' }
}

/**
 * The Active/Inactive switch: an inactive gateway leaves checkout at once and
 * keeps its keys and settings; switching it on restores what it had on.
 */
export async function setPaymentGatewayActive(
  tx: StoreTx,
  storeId: string,
  registry: PaymentRegistry,
  gatewayId: string,
  active: boolean,
): Promise<{ ok: boolean; message?: string }> {
  const current = await loadSettings(tx, storeId)
  if (active) {
    const sets = gatewayKeySets(current.providers, gatewayId)
    if (!sets.active) return { ok: false, message: 'Connect it first.' }
    const methods = checkoutMethodsOf(current)
    await updateStorePayments(tx, storeId, activateGateway(current, gatewayId, methods))
    return { ok: true }
  }
  const family = registry
    .ids()
    .filter((x) => x === gatewayId || registry.get(x)?.credentialsFrom === gatewayId)
  await updateStorePayments(tx, storeId, deactivateGateway(current, gatewayId, family))
  return { ok: true }
}

/** "Skip for now" on the first-time setup: the full page shows instead, and the guide can be reopened. */
export function skipPaymentSetup(
  tx: StoreTx,
  storeId: string,
  registry: PaymentRegistry,
  env: Pick<PaymentsEnv, 'secret' | 'previousSecrets'>,
  now: Date = new Date(),
) {
  return writeSettings(tx, storeId, registry, env, (s) => ({
    ...s,
    setupSkippedAt: now.toISOString(),
  }))
}

/**
 * The Connect page's "Test connection": the form's current values (a masked
 * secret means "the saved one") through the gateway's own read-only check.
 * Nothing is saved and nothing is created on the gateway.
 */
export async function testPaymentConnection(
  tx: StoreTx,
  storeId: string,
  registry: PaymentRegistry,
  env: Pick<PaymentsEnv, 'secret' | 'previousSecrets'>,
  providerId: string,
  fields: Record<string, string>,
  mode?: PaymentMode,
): Promise<ConnectionTestResult> {
  const factory = registry.get(providerId)
  if (!factory) return { ok: false, message: 'Install this app from Apps first.' }
  const sets = gatewayKeySets(
    decryptPaymentSettings(await loadSettings(tx, storeId), env.secret, env.previousSecrets)
      .providers,
    providerId,
  )
  // A masked secret means "the saved one" of the key set being edited.
  const stored = sets[mode ?? sets.active ?? 'live'] ?? {}
  const merged: Record<string, string> = { ...stored }
  for (const [k, v] of Object.entries(fields)) merged[k] = isMaskedSecret(v) ? (stored[k] ?? '') : v
  if (mode && MODE_FIELD_GATEWAYS.has(providerId)) merged.mode = mode
  // The webhook secret isn't needed to prove the keys work.
  merged.webhookSecret ||= 'not-needed-for-a-test'
  const built = registry.create(providerId, merged)
  if (!built.ok) return { ok: false, message: `Fill in: ${built.errors.join(', ')}` }
  if (!built.provider.testConnection) {
    return { ok: false, message: `${factory.label} can't be tested from here yet.` }
  }
  return built.provider.testConnection()
}
