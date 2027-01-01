import { describe, expect, it } from 'vitest'
import {
  automationsOf,
  changeOf,
  percentOf,
  type Setup,
  setupComplete,
  type Templates,
  templatesStep,
} from './whatsapp-state'

const setup = (over: Partial<Setup> = {}) =>
  ({
    number: { label: '+91 98100 •••••', verified: true },
    connected: true,
    access: 'live',
    required: ['order_placed', 'order_shipped', 'delivered'],
    automations: { off: ['order_shipped'], recoverAbandoned: false },
    ...over,
  }) as unknown as Setup

const tpl = (id: string, status: string) => ({
  id,
  name: id,
  status,
  preview: `${id} text`,
  body: '',
  examples: [],
  category: 'UTILITY',
})

const templates = (rows: ReturnType<typeof tpl>[], statusKnown = true) =>
  ({ statusKnown, templates: rows }) as unknown as Templates

describe('Apps → WhatsApp state', () => {
  it('step 3 is done only when all three order templates are approved', () => {
    const approved = templates([
      tpl('order_placed', 'approved'),
      tpl('order_shipped', 'approved'),
      tpl('delivered', 'approved'),
    ])
    expect(templatesStep(setup(), approved)).toBe('done')
    expect(setupComplete(setup(), approved)).toBe(true)
    expect(templatesStep(setup(), templates([tpl('order_placed', 'rejected')]))).toBe('rejected')
    expect(templatesStep(setup(), templates([], false))).toBe('todo')
    expect(setupComplete(setup({ connected: false }), approved)).toBe(false)
  })

  it('lists automations with the headline groups first and their on/off state', () => {
    const list = automationsOf(
      setup(),
      templates([
        tpl('refund_issued', 'approved'),
        tpl('login_code', 'approved'),
        tpl('order_shipped', 'pending'),
        tpl('checkout_recovery', 'approved'),
        tpl('cod_confirm', 'not_submitted'),
      ]),
    )
    expect(list.map((a) => [a.id, a.group, a.on])).toEqual([
      ['checkout_recovery', 'recovery', true],
      ['order_shipped', 'orders', false],
      ['cod_confirm', 'cod', true],
      ['refund_issued', 'more', true],
    ])
  })

  it('works out shares and changes', () => {
    expect(percentOf(45, 60)).toBe(75)
    expect(percentOf(1, 0)).toBe(0)
    expect(changeOf(15, 10)).toBe(50)
    expect(changeOf(3, 0)).toBeNull()
    expect(changeOf(0, 0)).toBe(0)
  })
})
