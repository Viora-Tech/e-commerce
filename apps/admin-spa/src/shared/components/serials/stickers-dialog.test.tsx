// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { toast } from 'sonner'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { serialStickersContent as copy } from '@/data/serial-stickers'
import StickersDialog from './stickers-dialog'

const { serials } = vi.hoisted(() => ({
  serials: { getNumberPlan: vi.fn(), makeNumbers: vi.fn(), printStickers: vi.fn() },
}))
vi.mock('@/lib/api-client', () => ({ api: { serials } }))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

const onMade = vi.fn()
const open = (max = 20) =>
  render(
    <StickersDialog
      product={{ variantId: 'v1', title: 'Veil', variantTitle: 'Black' }}
      max={max}
      onMade={onMade}
      onClose={vi.fn()}
    />,
  )
const tab = {
  closed: false,
  close: vi.fn(),
  location: { href: '' },
  document: { title: '', body: { textContent: '' } },
}

describe('StickersDialog', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    serials.getNumberPlan.mockImplementation(async (q: { prefix?: string; count: number }) => ({
      prefix: q.prefix ?? 'VEIL-',
      first: `${q.prefix ?? 'VEIL-'}00001`,
      last: `${q.prefix ?? 'VEIL-'}${String(q.count).padStart(5, '0')}`,
      lastPrint: null,
    }))
    vi.spyOn(window, 'open').mockReturnValue(tab as unknown as Window)
    URL.createObjectURL = vi.fn(() => 'blob:stickers')
    URL.revokeObjectURL = vi.fn()
  })

  it('opens with every unit, our default sticker and what comes out', async () => {
    open()
    expect(await screen.findByText('VEIL-00001 to VEIL-00020')).toBeTruthy()
    expect(screen.getByText('20 stickers on 2 pages')).toBeTruthy()
    expect(screen.getByText('20 units have no number.')).toBeTruthy()
    expect(screen.getByText('Label printer, 4 × 6 in · 12 on a page')).toBeTruthy()
    expect((screen.getByLabelText(copy.prefix) as HTMLInputElement).value).toBe('VEIL-')
  })

  it('starts with how the shop printed last time', async () => {
    serials.getNumberPlan.mockResolvedValue({
      prefix: 'VEIL-',
      first: 'VEIL-00001',
      last: 'VEIL-00020',
      lastPrint: { size: '75x50', paper: 'roll' },
    })
    open()
    expect(await screen.findByText('20 stickers on 20 pages')).toBeTruthy()
    expect(screen.getByText(copy.sizes['75x50'])).toBeTruthy()
  })

  it('says why a prefix or an amount will not do, and keeps the button off', async () => {
    open()
    await screen.findByText('VEIL-00001 to VEIL-00020')
    const prefix = screen.getByLabelText(copy.prefix)
    const submit = () =>
      screen.getByRole('button', { name: /^Make and print/ }) as HTMLButtonElement
    fireEvent.change(prefix, { target: { value: 'VE_IL' } })
    expect(screen.getByText(copy.prefixProblem.letters)).toBeTruthy()
    expect(submit().disabled).toBe(true)
    fireEvent.change(prefix, { target: { value: 'longprefix-' } })
    expect(await screen.findByText(copy.tooWide(9))).toBeTruthy()
    expect(submit().disabled).toBe(true)
    fireEvent.change(prefix, { target: { value: 'veil-' } })
    fireEvent.change(screen.getByLabelText(copy.count), { target: { value: '21' } })
    expect(screen.getByText(copy.countProblem(20))).toBeTruthy()
    expect(submit().disabled).toBe(true)
  })

  it('a press with no answer is sent again with the same request, never a second batch', async () => {
    serials.makeNumbers.mockRejectedValueOnce(new Error('network'))
    serials.makeNumbers.mockResolvedValueOnce({ serials: ['VEIL-00001', 'VEIL-00002'] })
    serials.printStickers.mockRejectedValueOnce(new Error('pdf'))
    serials.printStickers.mockResolvedValue({ file: new File(['%PDF'], 's.pdf') })
    open(2)
    await screen.findByText('VEIL-00001 to VEIL-00002')
    fireEvent.click(screen.getByRole('button', { name: 'Make and print 2' }))
    await waitFor(() => expect(tab.close).toHaveBeenCalledTimes(1))
    expect(onMade).not.toHaveBeenCalled()
    await waitFor(() =>
      expect(
        (screen.getByRole('button', { name: 'Make and print 2' }) as HTMLButtonElement).disabled,
      ).toBe(false),
    )
    fireEvent.click(screen.getByRole('button', { name: 'Make and print 2' }))
    // The numbers are safe though the PDF failed: only printing is tried again.
    await waitFor(() => expect(onMade).toHaveBeenCalledWith(['VEIL-00001', 'VEIL-00002']))
    const ids = serials.makeNumbers.mock.calls.map((c) => c[0].requestId)
    expect(ids[0]).toBe(ids[1])
    await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(2))
    const again = await screen.findByRole('button', { name: copy.again })
    await waitFor(() => expect((again as HTMLButtonElement).disabled).toBe(false))
    fireEvent.click(again)
    await waitFor(() => expect(tab.location.href).toBe('blob:stickers'))
    expect(serials.makeNumbers).toHaveBeenCalledTimes(2)
    expect((screen.getByLabelText(copy.prefix) as HTMLInputElement).disabled).toBe(true)
  })
})
