// @vitest-environment jsdom
import { render, screen } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { returnDetailContent } from '@/data/returns'
import ReceiveDialog from './receive-dialog'

vi.mock('@/lib/api-client', () => ({ api: {} }))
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
