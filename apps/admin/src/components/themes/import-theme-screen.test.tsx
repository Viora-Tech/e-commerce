// @vitest-environment jsdom
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { themeImportContent } from '@/data/theme-import'
import ImportThemeScreen from './import-theme-screen'

const shopify = vi.hoisted(() => vi.fn())
const push = vi.hoisted(() => vi.fn())
vi.mock('@/lib/api-client', () => ({ api: { themes: { import: { shopify } } } }))
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push }),
  usePathname: () => '/online-store/themes/import',
}))
vi.mock('@/components/layout/link', () => ({
  default: ({ children }: { children: unknown }) => children,
}))

const { dialog, screen: copy } = themeImportContent
const ID = '11111111-1111-4111-8111-111111111111'

/** A zip's first 30 bytes, then the first entry's name. */
const zip = (firstEntry: string) =>
  new File([new Uint8Array(30), firstEntry, '{}'], 'theme.zip', { type: 'application/zip' })

async function choose(file: File) {
  const user = userEvent.setup()
  const { container } = render(<ImportThemeScreen />)
  await user.upload(container.querySelector('input[type=file]') as HTMLInputElement, file)
  await user.click(await screen.findByRole('checkbox', { name: dialog.licenceConfirm }))
  return user
}

beforeEach(() => {
  shopify.mockReset()
  push.mockReset()
})

describe('ImportThemeScreen', () => {
  it('asks nothing about Shopify for a theme made here, then shows what it needs', async () => {
    shopify.mockResolvedValue({ theme: { id: ID, name: 'Summer' }, report: null })
    const file = zip('koomerce-theme.json')
    const user = await choose(file)
    expect(screen.getByText(copy.ours)).toBeTruthy()
    expect(screen.queryByLabelText(dialog.host)).toBeNull()
    await user.click(screen.getByRole('button', { name: copy.confirm }))
    await waitFor(() => expect(push).toHaveBeenCalledWith(`/online-store/themes/${ID}/uploaded`))
    expect(shopify).toHaveBeenCalledWith({ file })
  })

  it('keeps the Shopify import as it was', async () => {
    shopify.mockResolvedValue({ theme: { id: ID, name: 'Glide' }, report: {} })
    const user = await choose(zip('assets/base.css'))
    expect(screen.getByLabelText(dialog.host)).toBeTruthy()
    await user.click(screen.getByRole('button', { name: dialog.confirm }))
    await waitFor(() => expect(push).toHaveBeenCalledWith(`/online-store/themes/${ID}/import`))
  })
})
