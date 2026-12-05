import { describe, expect, it } from 'vitest'
import { CourierError, courierFetch, courierRefusalReason } from '../src/courier-error'
import { describeCourierFailure, describeCourierFailureForStaff } from '../src/estimate'

const reply = (status: number, body: string) => async () => new Response(body, { status })

describe('courier refusals keep their reason for staff', () => {
  it('reads remarks from a JSON 400 and shows it to staff, not shoppers', async () => {
    const err = await courierFetch('rapidshyp', 'https://x.test', {
      fetchImpl: reply(400, JSON.stringify({ status: false, remarks: 'Order id already exists' })),
    }).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(CourierError)
    expect((err as CourierError).status).toBe(400)
    expect((err as CourierError).reason).toBe('Order id already exists')
    expect(describeCourierFailureForStaff(err)).toBe(
      'The courier refused it: Order id already exists',
    )
    expect(describeCourierFailure(err)).toBe('The courier did not answer.')
  })

  it('joins nested error lists', async () => {
    const res = new Response(JSON.stringify({ errors: [{ message: 'pincode invalid' }, 'weight'] }))
    expect(await courierRefusalReason(res)).toBe('pincode invalid; weight')
  })

  it("reads Delhivery's rmk field", async () => {
    const err = await courierFetch('delhivery', 'https://x.test', {
      fetchImpl: reply(
        400,
        JSON.stringify({ success: false, rmk: 'ClientWarehouse matching query does not exist.' }),
      ),
    }).catch((e: unknown) => e)
    expect((err as CourierError).reason).toBe('ClientWarehouse matching query does not exist.')
    expect(describeCourierFailureForStaff(err)).toBe(
      'The courier refused it: ClientWarehouse matching query does not exist.',
    )
  })

  it('matches keys whatever their case and looks inside data', async () => {
    const res = new Response(JSON.stringify({ Status: 400, data: { Remarks: 'Order locked' } }))
    expect(await courierRefusalReason(res)).toBe('Order locked')
  })

  it("names RapidShyp's not_updated_fields when there is no remark", async () => {
    const res = new Response(
      JSON.stringify({ status: 'failure', remarks: '', not_updated_fields: 'packageDetails' }),
    )
    expect(await courierRefusalReason(res)).toBe('not updated: packageDetails')
  })

  it('falls back to the JSON body in short, without credentials or links', async () => {
    const res = new Response(
      JSON.stringify({
        status: 'FAILED',
        partial_update: false,
        apiKey: 'k-123',
        path: '/rapidshyp/apis/v1/order_update',
        hint: 'see https://docs.example/x?token=t',
      }),
    )
    expect(await courierRefusalReason(res)).toBe(
      '{"status":"FAILED","partial_update":false,"hint":"see [link]"}',
    )
  })

  it('says what came back when a 4xx has no reason', async () => {
    const empty = await courierFetch('rapidshyp', 'https://x.test', {
      fetchImpl: reply(400, ''),
    }).catch((e: unknown) => e)
    expect((empty as CourierError).message).toBe(
      'rapidshyp returned HTTP 400 with an empty reply, no reason given.',
    )
    const page = await courierFetch('rapidshyp', 'https://x.test', {
      fetchImpl: reply(400, '<html><body>Bad</body></html>'),
    }).catch((e: unknown) => e)
    expect((page as CourierError).message).toBe(
      'rapidshyp returned HTTP 400 with an error page, no reason given.',
    )
    expect((page as CourierError).reason).toBe(undefined)
  })

  it('ignores HTML error pages and empty bodies', async () => {
    expect(await courierRefusalReason(new Response('<html><body>Bad</body></html>'))).toBe(
      undefined,
    )
    expect(await courierRefusalReason(new Response(''))).toBe(undefined)
  })

  it('shows staff our own sentence for an answer we could not use', () => {
    const err = new CourierError(
      'bad_response',
      'rapidshyp',
      'RapidShyp created order 2471 but sent back no shipment id. Cancel it there before booking again.',
    )
    expect(describeCourierFailureForStaff(err)).toBe(err.message)
    expect(describeCourierFailure(err)).toBe('The courier answered with an error.')
  })

  it('keeps a 5xx as did not answer', async () => {
    const err = await courierFetch('rapidshyp', 'https://x.test', {
      fetchImpl: reply(502, JSON.stringify({ message: 'upstream' })),
    }).catch((e: unknown) => e)
    expect((err as CourierError).reason).toBe(undefined)
    expect(describeCourierFailureForStaff(err)).toBe('The courier did not answer.')
  })
})
