// @vitest-environment jsdom
import { render, screen, waitFor } from '@testing-library/react'
import { beforeEach, expect, it, vi } from 'vitest'
import { claimSerialContent as copy } from '@/data/serials-flows'
import ClaimSerialNotice from './claim-serial-notice'

const { checkClaim } = vi.hoisted(() => ({ checkClaim: vi.fn() }))
vi.mock('@/lib/api-client', () => ({ api: { serials: { checkClaim } } }))
vi.mock('@/hooks/use-permissions', () => ({
  usePermissions: () => ({ member: null, loading: false, hasPermission: () => true }),
}))

const unit = (number: number | null) => ({ id: 'u1', order: number ? { number } : null })
const show = (answer: object) => {
  checkClaim.mockResolvedValue({ serial: 'HL-1', unit: null, sent: [], cameBack: [], ...answer })
  render(<ClaimSerialNotice returnId="r" serial="HL-1" />)
}

beforeEach(() => {
  checkClaim.mockReset()
})

it('says it matches, and links to the unit', async () => {
  show({ result: 'match', unit: unit(2481), sent: ['HL-1'] })
  expect(await screen.findByText(copy.title.match)).toBeTruthy()
  expect(screen.getByText(/went out with order #2481/)).toBeTruthy()
  expect(screen.getByRole('button', { name: copy.open }).getAttribute('href')).toContain('u1')
})

it('names the other order, with what we did send', async () => {
  show({ result: 'other_order', unit: unit(2402), sent: ['HL-9'] })
  expect(await screen.findByText(copy.title.other_order)).toBeTruthy()
  expect(screen.getByText(/with order #2402\. We sent: HL-9\./)).toBeTruthy()
})

it('never calls a unit on our own shelf another order', async () => {
  show({ result: 'other_order', unit: unit(null) })
  expect(await screen.findByText(copy.noOrder)).toBeTruthy()
  expect(screen.queryByText(copy.title.other_order)).toBeNull()
})

it('names the unit that came back when nobody typed a serial', async () => {
  show({ result: 'no_serial', serial: null, sent: ['HL-1'], cameBack: ['HL-2'] })
  expect(await screen.findByText(copy.cameBack('HL-2'))).toBeTruthy()
  expect(screen.queryByText(copy.title.no_serial)).toBeNull()
  expect(screen.queryByText(copy.sent('HL-1'))).toBeNull()
})

it('shows nothing for a product that does not track serials', async () => {
  show({ result: 'not_tracked' })
  await waitFor(() => expect(checkClaim).toHaveBeenCalled())
  expect(screen.queryByRole('status')).toBeNull()
})

it('says nothing when the check cannot be read', async () => {
  checkClaim.mockRejectedValue(new Error('down'))
  render(<ClaimSerialNotice returnId="r" serial="HL-1" />)
  await waitFor(() => expect(checkClaim).toHaveBeenCalled())
  expect(screen.queryByRole('status')).toBeNull()
})
