import { describe, expect, it } from 'vitest'
import { pageRows } from './checkout-page-compare'

describe('pageRows', () => {
  it('logs the hand-back reason when Rust has no plan', () => {
    expect(pageRows({ plan: null, fallback: 'checkout-page:signed-in' })).toEqual([
      ['page-plan', 'checkout-page:signed-in'],
    ])
    expect(pageRows({ plan: null, fallback: null })).toEqual([['page-plan', 'no plan']])
  })

  it('logs one row when the page is the same', () => {
    expect(pageRows({ plan: { same: true }, fallback: null })).toEqual([['page-plan', 'same']])
  })

  it('refuses an answer that is not a plan', () => {
    const odd = { plan: { same: 'yes' } as never, fallback: null }
    expect(pageRows(odd)).toEqual([['page-plan', 'answer not a plan']])
  })

  it('names each differing read and where the HTML parts', () => {
    const rows = pageRows({
      plan: {
        same: false,
        differs: [{ field: 'methods', ts: '[{"id":"cod"}]', rs: '[]' }],
        html: { same: false, at: 120, ts: '<p>a', rs: '<p>b' },
      },
      fallback: null,
    })
    expect(rows).toEqual([
      ['page-plan', 'differs'],
      ['page-plan:methods', 'ts=[{"id":"cod"}] rs=[]'],
      ['page-plan:html', 'at=120 ts=<p>a rs=<p>b'],
    ])
  })

  it('keeps a signed-in page out of the HTML row', () => {
    const rows = pageRows({
      plan: {
        same: false,
        differs: [{ field: 'methods', ts: '[]', rs: '[{"id":"cod"}]' }],
        html: { same: false, at: 9, ts: '<p>Asha Verma', rs: '<p>98123 45670' },
      },
      fallback: null,
      private: true,
    })
    expect(rows).toEqual([
      ['page-plan', 'differs'],
      ['page-plan:methods', 'ts=[] rs=[{"id":"cod"}]'],
      ['page-plan:html', 'at=9 ts=* rs=*'],
    ])
  })

  it('keeps each side short', () => {
    const long = 'x'.repeat(500)
    const rows = pageRows({
      plan: { same: false, differs: [{ field: 'discount', ts: long, rs: long }] },
      fallback: null,
    })
    expect(rows[1]?.[1].length).toBe('ts= rs='.length + 400)
  })
})
