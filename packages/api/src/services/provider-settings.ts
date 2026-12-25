import {
  baseProviderId,
  decryptProviderSettings,
  encryptProviderSettings,
  isEncryptedSecret,
  maskProviderSettings,
  mergeMaskedSecrets,
  type ProviderSettings,
} from '@commerce/core'
import type { ProviderField } from '@commerce/payments'
import { ORPCError } from '@orpc/server'

/** What both registries (payments, notifications) expose; enough to validate a config. */
type FactoryLookup = {
  ids(): string[]
  get(id: string):
    | {
        label: string
        fields: ProviderField[]
        /** Payments only: the factory whose saved keys this one borrows. */
        credentialsFrom?: string | undefined
        validateConfig(raw: unknown): { ok: true } | { ok: false; errors: string[] }
      }
    | undefined
}

type AvailableProvider = {
  id: string
  label: string
  fields: ProviderField[]
  /** Set when this method runs on another provider's keys (configure that one first). */
  credentialsFrom?: string | undefined
}

/** The provider list the admin form renders; nothing about a provider is hard-coded there. */
export function availableProviders(registry: FactoryLookup): AvailableProvider[] {
  return registry.ids().map((id) => {
    const f = registry.get(id)
    return {
      id,
      label: f?.label ?? id,
      fields: f?.fields ?? [],
      ...(f?.credentialsFrom ? { credentialsFrom: f.credentialsFrom } : {}),
    }
  })
}

const maskAll = (cfg: Record<string, string>): Record<string, string> =>
  Object.fromEntries(Object.entries(cfg).map(([k, v]) => [k, v ? `••••${v.slice(-4)}` : v]))

/**
 * Decrypt then mask, so the UI sees ••••last4 of the real value, never of the ciphertext.
 *
 * A provider the registry does not know (an app the store uninstalled keeps its saved keys
 * so a reinstall picks them up, but its field list is gone) has every value masked: without
 * its fields we cannot tell which one is a secret, and a secret named e.g. `merchantKey`
 * would otherwise go out in clear (#1915). Saving a masked value keeps the stored one.
 */
export function presentProviderSettings<S extends ProviderSettings>(
  s: S,
  secret: string,
  registry?: FactoryLookup,
  previousSecrets: string[] = [],
): S {
  // A gateway's waiting key set (`razorpay~live`) has that gateway's fields.
  const fieldsOf = registry ? (id: string) => registry.get(baseProviderId(id))?.fields : undefined
  const masked = maskProviderSettings(decryptProviderSettings(s, secret, previousSecrets), fieldsOf)
  if (!registry) return masked
  const providers: ProviderSettings['providers'] = {}
  for (const [id, cfg] of Object.entries(masked.providers)) {
    providers[id] = registry.get(baseProviderId(id)) ? cfg : maskAll(cfg)
  }
  return { ...masked, providers }
}

/**
 * Turn a form submission into what gets stored. A masked secret (••••1234)
 * means "unchanged" and the stored encrypted value is kept; every enabled
 * provider is validated by its factory; the result is encrypted.
 */
export function prepareProviderSettings<S extends ProviderSettings>(
  input: S,
  current: S,
  registry: FactoryLookup,
  secret: string,
  kind: string,
): S {
  const merged = { ...input, providers: { ...input.providers } }
  for (const [id, cfg] of Object.entries(merged.providers)) {
    const kept = mergeMaskedSecrets(current.providers[id] ?? {}, cfg)
    if (!kept.ok) {
      throw new ORPCError('BAD_REQUEST', {
        message: `You changed "${kept.field}", so type the secret key again. For safety, a saved key is never reused for a new bucket or address.`,
      })
    }
    merged.providers[id] = kept.merged
  }
  for (const id of merged.enabled) {
    const f = registry.get(id)
    if (!f) throw new ORPCError('BAD_REQUEST', { message: `Unknown ${kind} ${id}` })
    // A method on another provider's keys is validated with those keys beneath its own.
    const borrowed = f.credentialsFrom ? (merged.providers[f.credentialsFrom] ?? {}) : {}
    // Validators see a placeholder for encrypted values; they only check presence and shape.
    const check = f.validateConfig(
      Object.fromEntries(
        Object.entries({ ...borrowed, ...(merged.providers[id] ?? {}) }).map(([k, v]) => [
          k,
          isEncryptedSecret(v) ? 'x'.repeat(8) : v,
        ]),
      ),
    )
    if (!check.ok) {
      throw new ORPCError('BAD_REQUEST', { message: `${f.label}: ${check.errors.join(', ')}` })
    }
  }
  return encryptProviderSettings(merged, secret, (id) => registry.get(baseProviderId(id))?.fields)
}
