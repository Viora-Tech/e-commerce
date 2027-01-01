import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createShipmentContent } from '@/data/create-shipment'

const toast = vi.hoisted(() => ({ error: vi.fn() }))
vi.mock('sonner', () => ({ toast }))

const { toastPickupRefusal, walletAmounts } = await import('./pickup-refusal-toast')
const copy = createShipmentContent.pickupDrawer

const NEW_TEXT =
  "Pickup not booked: Delhivery wallet is low. The wallet has ₹81.32. Delhivery needs ₹500 before it takes a pickup from Koomerce. Top up the wallet and try again, or add this parcel to a pickup in Delhivery One (Orders → Ready to ship → Add to pickup). Delhivery One doesn't check the wallet."
const OLD_TEXT =
  'Delhivery wallet has ₹81.32, under the ₹500 Delhivery needs before it takes a pickup request from Koomerce. Top up the wallet and request again, or book this pickup in Delhivery One (Orders → Ready to ship → Add to pickup), which does not check the wallet.'

describe('Delhivery low-wallet pickup toast', () => {
  beforeEach(() => toast.error.mockClear())

  it('reads the balance and minimum from the new and the older wording', () => {
    expect(walletAmounts(NEW_TEXT)).toEqual({ balance: '₹81.32', minimum: '₹500' })
    expect(walletAmounts(OLD_TEXT)).toEqual({ balance: '₹81.32', minimum: '₹500' })
  })

  it('shows the short title, the text under it and the Delhivery One button', () => {
    toastPickupRefusal(OLD_TEXT, copy)
    const [title, data] = toast.error.mock.calls[0] ?? []
    expect(title).toBe('Pickup not booked: Delhivery wallet is low')
    expect(data.description).toBe(
      "The wallet has ₹81.32. Delhivery needs ₹500 before it takes a pickup from Koomerce. Top up the wallet and try again, or add this parcel to a pickup in Delhivery One (Orders → Ready to ship → Add to pickup). Delhivery One doesn't check the wallet.",
    )
    expect(data.action.label).toBe('Open Delhivery One')
  })

  it('shows any other refusal as it came', () => {
    toastPickupRefusal('Pickup location is closed today.', copy)
    expect(toast.error).toHaveBeenCalledWith('Pickup location is closed today.')
  })
})
