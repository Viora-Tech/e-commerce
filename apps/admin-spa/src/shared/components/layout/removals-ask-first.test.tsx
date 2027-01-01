// @vitest-environment jsdom
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import type { ReactElement } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import WhatsappSignupCard from '@/components/apps/messages/whatsapp-signup-card'
import PixelCard from '@/components/apps/pixels/pixel-card'
import ConnectPage from '@/components/apps/shopify-import/connect-page'
import XKeysCard from '@/components/apps/social/x-keys-card'
import BuilderTemplatesDialog from '@/components/growth/campaigns/visual-builder/builder-templates-dialog'
import LoginAppDialog from '@/components/settings/login-app-dialog'
import { customerAccountsContent } from '@/data/customer-accounts'
import { emailBuilderContent } from '@/data/email-builder'
import { pixelsContent } from '@/data/pixels'
import { shopifyImportContent } from '@/data/shopify-import'
import { socialSetupContent } from '@/data/social-setup'
import { whatsappSignupContent } from '@/data/whatsapp-signup'

/** The removal each screen calls; every one must wait for the confirm button. */
const remove = vi.hoisted(() => vi.fn(async () => ({ ok: true })))

vi.mock('@/lib/api-client', () => ({
  api: {
    platformApps: {
      whatsapp: async () => ({
        signup: null,
        account: { status: 'active', connectedAt: new Date(0), detail: {} },
      }),
      disconnectWhatsapp: remove,
    },
    shopifyImport: {
      connection: async () => ({
        shopDomain: 'shop.myshopify.com',
        shopName: 'Shop',
        authMode: 'token',
        tokenHint: '1234',
        verifiedAt: null,
        scopes: [],
      }),
      preflight: async () => [],
      disconnect: remove,
    },
    customerAccounts: { removeApp: remove },
    social: { removeXKeys: remove },
    pixels: { clearToken: remove },
    marketing: {
      emailTemplates: {
        list: async () => [{ id: 't1', name: 'Diwali' }],
        starters: async () => [],
        delete: remove,
      },
    },
  },
}))
vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: vi.fn(), push: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}))
vi.mock('@/components/apps/shopify-import/connect-form', () => ({ default: () => null }))
vi.mock('@/components/apps/shopify-import/scopes-card', () => ({ default: () => null }))
vi.mock('@/components/apps/shopify-import/preflight-card', () => ({ default: () => null }))

const noop = () => undefined
const sheet = customerAccountsContent.sheet
const x = socialSetupContent.accounts.x
const templates = emailBuilderContent.templates
const pixel = {
  id: 'p1',
  pixelId: '1',
  name: 'Shop',
  status: 'active',
  hasToken: true,
  tokenHint: '1234',
  events: [],
  purchaseTrigger: 'paid',
  testEventCode: null,
  lastSentAt: null,
} as unknown as Parameters<typeof PixelCard>[0]['pixel']
const settings = {
  settings: { xClientId: 'client', xSecretSaved: true },
  x: { callbackUrl: 'https://example.test', connectReady: false, scopes: [] },
} as unknown as Parameters<typeof XKeysCard>[0]['settings']

type Case = {
  name: string
  ui: ReactElement
  /** Clicked first: a tab or a menu the button sits in. */
  open?: { role: string; name: string | RegExp }
  button: { role: string; name: string }
  title: string
  confirm: string
}

const cases: Case[] = [
  {
    name: 'WhatsApp disconnect',
    ui: <WhatsappSignupCard />,
    button: { role: 'button', name: whatsappSignupContent.disconnect },
    title: whatsappSignupContent.disconnectTitle,
    confirm: whatsappSignupContent.disconnect,
  },
  {
    name: 'Shopify import disconnect',
    ui: <ConnectPage />,
    button: { role: 'button', name: shopifyImportContent.connect.disconnect },
    title: shopifyImportContent.connect.disconnectTitle,
    confirm: shopifyImportContent.connect.disconnect,
  },
  {
    name: 'customer login app keys',
    ui: (
      <LoginAppDialog
        provider="google"
        onOpenChange={noop}
        fields={{ google: [], apple: [], facebook: [], truecaller: [] }}
        saved={{}}
        redirectUrl="https://example.test"
        onSaved={noop}
      />
    ),
    button: { role: 'button', name: sheet.remove },
    title: sheet.removeTitle,
    confirm: sheet.remove,
  },
  {
    name: 'X keys',
    ui: <XKeysCard settings={settings} onChanged={noop} />,
    button: { role: 'button', name: x.removeKeys },
    title: x.removeTitle,
    confirm: x.removeKeys,
  },
  {
    name: 'pixel token',
    ui: <PixelCard pixel={pixel} onChanged={noop} />,
    open: { role: 'button', name: /more actions/i },
    button: { role: 'menuitem', name: pixelsContent.card.removeToken },
    title: pixelsContent.card.removeTokenTitle,
    confirm: pixelsContent.card.removeToken,
  },
  {
    name: 'saved email template',
    ui: <BuilderTemplatesDialog open onOpenChange={noop} getEditor={() => null} brand={null} />,
    open: { role: 'tab', name: new RegExp(emailBuilderContent.gallery.savedTab) },
    button: { role: 'button', name: templates.delete('Diwali') },
    title: templates.deleteTitle('Diwali'),
    confirm: templates.deleteConfirm,
  },
]

describe('removals ask first', () => {
  beforeEach(() => {
    remove.mockClear()
  })

  it.each(cases)('$name waits for the confirm button', async (c) => {
    render(c.ui)
    await act(async () => undefined)
    if (c.open) {
      const opener = await screen.findByRole(c.open.role, { name: c.open.name })
      await act(async () => {
        fireEvent.click(opener)
      })
    }
    const button = await screen.findByRole(c.button.role, { name: c.button.name })
    await act(async () => {
      fireEvent.click(button)
    })
    const dialog = await screen.findByRole('alertdialog', { name: c.title })
    expect(remove).not.toHaveBeenCalled()

    await act(async () => {
      fireEvent.click(within(dialog).getByRole('button', { name: c.confirm }))
    })
    expect(remove).toHaveBeenCalledTimes(1)
  })
})
