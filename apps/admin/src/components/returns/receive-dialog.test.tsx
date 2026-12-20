// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { expect, it, type Mock, vi } from 'vitest'
import { returnDetailContent } from '@/data/returns'
import { returnSerialsContent } from '@/data/serials-flows'
import ReceiveDialog from './receive-dialog'

const { api } = vi.hoisted(() => ({ api: {} as Record<string, Record<string, Mock>> }))
vi.mock('@/lib/api-client', () => ({ api }))
vi.mock('@/hooks/use-copy', () => ({ useCopy: (copy: unknown) => copy }))

const { receive } = returnDetailContent
const open = (faulty: boolean) =>
  render(
    <ReceiveDialog
      returnId="r"
      open
      restockByDefault
      faulty={faulty}
      onClose={vi.fn()}
      onDone={vi.fn()}
    />,
  )
const picked = () => screen.getByRole('radio', { checked: true }).closest('[data-slot=field]')
const restock = () => screen.getByRole('checkbox', { name: receive.restock })

it('a warranty claim arrives as damaged and off sale; a return keeps the shop rule', () => {
  const claim = open(true)
  expect(picked()?.textContent).toContain(receive.damaged)
  expect(restock().getAttribute('aria-checked')).toBe('false')
  claim.unmount()
  open(false)
  expect(picked()?.textContent).toContain(receive.good)
  expect(restock().getAttribute('aria-checked')).toBe('true')
})

it('asks which serial came back only when it has to, and lets staff skip it', async () => {
  const units = [{ serial: 'HL-1' }, { serial: 'HL-2' }]
  api.serials = { getForReturn: vi.fn().mockResolvedValue({ units, mustPick: true, quantity: 1 }) }
  api.returns = { receive: vi.fn().mockResolvedValue({}) }
  const page = open(false)
  fireEvent.click(await screen.findByRole('checkbox', { name: 'HL-2' }))
  fireEvent.click(screen.getByRole('button', { name: receive.confirm }))
  await waitFor(() =>
    expect(api.returns?.receive).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'r', serials: ['HL-2'] }),
    ),
  )
  page.unmount()

  api.serials.getForReturn?.mockResolvedValue({ units, mustPick: false, quantity: 1 })
  open(false)
  await waitFor(() => expect(api.serials?.getForReturn).toHaveBeenCalledTimes(2))
  expect(screen.queryByText(returnSerialsContent.question)).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: receive.confirm }))
  await waitFor(() => expect(api.returns?.receive).toHaveBeenCalledTimes(2))
  expect(api.returns.receive?.mock.calls[1]?.[0]).not.toHaveProperty('serials')
})
