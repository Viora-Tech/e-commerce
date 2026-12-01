// @vitest-environment jsdom
import { canNeedApproval, type Permission } from '@commerce/core/permissions'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { resourcePermissions } from './role-access'
import RoleEditor, { type EditableRole } from './role-editor'

const router = vi.hoisted(() => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }))
const staff = vi.hoisted(() => ({ saveRole: vi.fn(), saveRoleApprovals: vi.fn() }))
const revalidateStaff = vi.hoisted(() => vi.fn())
const access = vi.hoisted(() => ({ isOwner: true }))

vi.mock('next/navigation', () => ({
  useRouter: () => router,
  usePathname: () => '/settings/staff/roles/r1',
  useSearchParams: () => new URLSearchParams(),
}))
vi.mock('@/lib/api-client', () => ({ api: { staff } }))
vi.mock('@/app/(admin)/settings/staff/actions', () => ({ revalidateStaff }))
vi.mock('@/hooks/use-permissions', () => ({
  refreshPermissions: vi.fn(),
  usePermissions: () => ({
    member: { isOwner: access.isOwner },
    loading: false,
    hasPermission: () => true,
  }),
}))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

const orders = resourcePermissions('orders')
const ordersAsk = orders.filter(canNeedApproval)

/** The Administrator role as production had it before the owner's save: every change asks. */
const administrator: EditableRole = {
  id: 'r1',
  name: 'Administrator',
  description: null,
  isSystem: true,
  slug: 'administrator',
  permissions: orders,
  needsApproval: ordersAsk as Permission[],
}

/** Opens the Orders area (Shopify's accordion row) and returns its list of permissions. */
async function openOrders(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole('button', { name: /^Orders/ }))
  const list = document.getElementById('perm-group-orders')
  if (!list) throw new Error('Orders did not open')
  return within(list)
}

beforeEach(() => {
  router.push.mockReset()
  router.refresh.mockReset()
  staff.saveRole.mockReset().mockResolvedValue({ id: 'r1' })
  staff.saveRoleApprovals.mockReset().mockResolvedValue({ ok: true })
  revalidateStaff.mockReset().mockResolvedValue(undefined)
  access.isOwner = true
})

describe('RoleEditor', { timeout: 20_000 }, () => {
  it('opens an area to one checkbox per permission, plus Ask first where it can wait', async () => {
    const user = userEvent.setup()
    render(<RoleEditor initial={administrator} />)
    const list = await openOrders(user)
    expect(list.getByText('View')).toBeTruthy()
    // Every grant is ticked; View can never ask, so only the others carry an Ask first box.
    const asks = list.getAllByRole('checkbox', { name: /^Ask first:/ })
    expect(asks).toHaveLength(ordersAsk.length)
    expect(list.getAllByRole('checkbox')).toHaveLength(orders.length + ordersAsk.length)
  })

  it('keeps a built-in role’s grants: unticking View changes nothing', async () => {
    const user = userEvent.setup()
    render(<RoleEditor initial={administrator} />)
    const list = await openOrders(user)
    const view = list.getAllByRole('checkbox')[0] as HTMLElement
    await user.click(view)
    expect(view.getAttribute('aria-checked')).toBe('true')
  })

  it('unticking Ask first, then Save: saves the ticks and drops every cached Staff page (#1623)', async () => {
    const user = userEvent.setup()
    render(<RoleEditor initial={administrator} />)
    const list = await openOrders(user)
    for (const ask of list.getAllByRole('checkbox', { name: /^Ask first:/ })) await user.click(ask)
    expect(screen.getByText(`${orders.length} allowed`)).toBeTruthy()

    await user.click(screen.getByRole('button', { name: 'Save role' }))
    await waitFor(() => expect(router.push).toHaveBeenCalledWith('/settings/staff/roles'))
    // A built-in role's grants are never sent; only the owner's Ask first ticks are.
    expect(staff.saveRole).not.toHaveBeenCalled()
    expect(staff.saveRoleApprovals).toHaveBeenCalledWith({ roleId: 'r1', permissions: [] })
    expect(revalidateStaff).toHaveBeenCalledTimes(1)
    expect(router.refresh).toHaveBeenCalled()
  })

  it('a member who is not the owner cannot change Ask first and has no Save', async () => {
    access.isOwner = false
    const user = userEvent.setup()
    render(<RoleEditor initial={administrator} />)
    const list = await openOrders(user)
    const ask = list.getAllByRole('checkbox', { name: /^Ask first:/ })[0] as HTMLElement
    await user.click(ask)
    expect(ask.getAttribute('aria-checked')).toBe('true')
    expect(screen.queryByRole('button', { name: 'Save role' })).toBeNull()
  })
})
