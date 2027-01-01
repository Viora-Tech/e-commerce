import { beforeEach, describe, expect, it, vi } from 'vitest'

const revalidatePath = vi.fn()
vi.mock('server-only', () => ({}))
vi.mock('next/cache', () => ({ revalidatePath }))

const { staffPagesInterceptor } = await import('./staff-pages-interceptor')

function run(pathname: string, status: number | null) {
  const result = status === null ? { matched: false } : { matched: true, response: { status } }
  return staffPagesInterceptor()({
    request: { url: new URL(`https://admin.test${pathname}`) },
    next: () => Promise.resolve(result),
  })
}

describe('staffPagesInterceptor', () => {
  beforeEach(() => revalidatePath.mockClear())

  it('drops the Staff pages after a role is saved, its approvals saved or it is deleted', async () => {
    await run('/api/rpc/staff/saveRole', 200)
    await run('/api/rpc/staff/saveRoleApprovals', 200)
    await run('/api/rpc/staff/deleteRole', 200)
    expect(revalidatePath).toHaveBeenCalledTimes(3)
    expect(revalidatePath).toHaveBeenCalledWith('/settings/staff', 'layout')
  })

  it('leaves them after a failed write, a read or another procedure', async () => {
    await run('/api/rpc/staff/saveRole', 403)
    await run('/api/rpc/staff/roles', 200)
    await run('/api/rpc/products/list', 200)
    await run('/api/rpc/staff/deleteRole', null)
    expect(revalidatePath).not.toHaveBeenCalled()
  })

  it('passes the answer through unchanged', async () => {
    await expect(run('/api/rpc/staff/saveRole', 200)).resolves.toEqual({
      matched: true,
      response: { status: 200 },
    })
  })
})
