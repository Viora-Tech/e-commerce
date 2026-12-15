// @vitest-environment jsdom
import { defaultPreferences } from '@commerce/core/preferences'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { customizeStoreSettingsContent as copy } from '@/data/customize-store-settings'
import { withSaved } from '@/lib/use-store-preferences'
import StoreSettingsAccordion from './store-settings-accordion'

const store = vi.hoisted(() => ({
  getPreferences: vi.fn(),
  updatePreferences: vi.fn(),
  getGeneral: vi.fn(),
  updateGeneral: vi.fn(),
}))
vi.mock('@/lib/api-client', () => ({ api: { store } }))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

const general = {
  name: 'Waimers',
  timezone: 'Asia/Kolkata',
  gstin: 'X',
  gstRatePercent: 18,
  currency: 'INR',
}

beforeEach(() => {
  store.getPreferences.mockReset().mockResolvedValue(defaultPreferences)
  store.updatePreferences.mockReset().mockImplementation(async (next: unknown) => next)
  store.getGeneral.mockReset().mockResolvedValue(general)
  store.updateGeneral
    .mockReset()
    .mockImplementation(async (next: object) => ({ ...general, ...next }))
})

const open = async (title: string) => {
  const user = userEvent.setup()
  render(<StoreSettingsAccordion />)
  await user.click(screen.getByRole('button', { name: title }))
  return user
}

describe('Store settings in the editor (frame 80)', () => {
  it('opens one setting at a time', async () => {
    const user = await open(copy.name.title)
    expect(await screen.findByRole('textbox', { name: copy.name.label })).toBeTruthy()
    await user.click(screen.getByRole('button', { name: copy.search.title }))
    expect(
      screen.getByRole('button', { name: copy.name.title }).getAttribute('aria-expanded'),
    ).toBe('false')
  })

  it('saves the store name alone, leaving the tax fields out', async () => {
    const user = await open(copy.name.title)
    const name = await screen.findByRole('textbox', { name: copy.name.label })
    expect(screen.queryByRole('button', { name: copy.save })).toBeNull()
    await user.type(name, ' India')
    await user.click(screen.getByRole('button', { name: copy.save }))
    expect(store.updateGeneral).toHaveBeenCalledWith({
      name: 'Waimers India',
      timezone: 'Asia/Kolkata',
    })
  })

  it('locks the store only on Save, and only with a long enough password', async () => {
    const user = await open(copy.password.title)
    await user.click(await screen.findByRole('switch'))
    expect(store.updatePreferences).not.toHaveBeenCalled()
    const save = () => screen.getByRole<HTMLButtonElement>('button', { name: copy.save })
    expect(save().disabled).toBe(true)
    await user.type(screen.getByLabelText(copy.password.password), 'abcd')
    await user.click(save())
    expect(store.updatePreferences).toHaveBeenCalledWith(
      expect.objectContaining({
        password: expect.objectContaining({ enabled: true, password: 'abcd' }),
      }),
    )
  })

  it('takes what another form saved and keeps its own unsaved part', () => {
    const before = defaultPreferences
    const form = { ...before, seo: { ...before.seo, title: 'Mine' } }
    const saved = {
      ...before,
      seo: { ...before.seo, title: 'Theirs' },
      password: { ...before.password, message: 'Soon' },
    }
    expect(withSaved(form, before, saved)).toEqual({ ...saved, seo: form.seo })
  })
})
