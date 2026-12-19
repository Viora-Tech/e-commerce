import { describe, expect, it, vi } from 'vitest'
import { customersCopy } from '../src/data/customers'
import { inboxCopy } from '../src/data/inbox'
import {
  lastSpoken,
  shortAgo,
  systemLine,
  threadItems,
  waitOf,
  windowLeft,
  withNewest,
  withOlder,
} from '../src/lib/chat-thread'
import { customerFacts, customerMarks, ordersWord } from '../src/lib/customer-words'
import { canRetry, marked, type Outgoing, queued, waiting } from '../src/lib/outbox-rules'
import { addRecent, parseRecent, RECENT_MAX } from '../src/lib/recent-list'
import { bestMatch, canSearch } from '../src/lib/search-match'

// The words' language is kept in the phone's keychain, which a test run does not have.
vi.mock('expo-secure-store', () => ({}))

const person = (id: string, name: string, email = `${id}@x.in`) => ({ id, name, email })

describe('search', () => {
  const customers = [person('c1', 'Kavya Nair'), person('c2', 'Kabir Rao')]
  const orders = [{ id: 'o1', number: 2480 }]
  const products = [{ id: 'p1', title: 'Arm Sleeve' }]
  const found = { orders, customers, products }

  it('puts the exact order, person or product on top, and never a guess', () => {
    expect(bestMatch('#2480', found)).toEqual({ kind: 'order', id: 'o1' })
    expect(bestMatch('c2@x.in', found)).toEqual({ kind: 'customer', id: 'c2' })
    expect(bestMatch('kavya', found)).toEqual({ kind: 'customer', id: 'c1' })
    expect(bestMatch('arm sleeve', found)).toEqual({ kind: 'product', id: 'p1' })
    expect(bestMatch('ka', found)).toBeNull()
    expect(bestMatch('248', found)).toBeNull()
  })

  it('takes a whole phone number as that customer', () => {
    const one = { ...found, customers: [person('c1', 'Kavya Nair')] }
    expect(bestMatch('+91 98765 43210', one)).toEqual({ kind: 'customer', id: 'c1' })
  })

  it('starts at two letters, or one digit', () => {
    expect([canSearch('k'), canSearch('ka'), canSearch('7'), canSearch('#7')]).toEqual([
      false,
      true,
      true,
      true,
    ])
  })

  it('keeps recent searches short, newest first, without the half-typed ones', () => {
    expect(addRecent(['kav', 'arm'], 'Kavya')).toEqual(['Kavya', 'arm'])
    expect(addRecent(['arm'], '  ')).toEqual(['arm'])
    const many = ['a1', 'b2', 'c3', 'd4', 'e5', 'f6', 'g7'].reduce(addRecent, [])
    expect(many).toHaveLength(RECENT_MAX)
    expect(many[0]).toBe('g7')
    expect(parseRecent('not json').terms).toEqual([])
  })
})

describe('customers', () => {
  it('marks repeat, new and business buyers', () => {
    const now = new Date('2026-12-19T10:00:00Z')
    const c = { orderCount: 2, createdAt: new Date('2026-12-01T00:00:00Z'), hasGstin: false }
    expect(customerMarks(c, now)).toEqual(['repeat', 'new'])
    expect(ordersWord(1, customersCopy)).toBe('1 order')
  })

  it('counts prepaid orders without cancelled and test ones, and undelivered apart', () => {
    const order = { status: 'open' as const, paymentMethod: 'razorpay', isTest: false }
    expect(
      customerFacts({
        orders: [
          order,
          { ...order, paymentMethod: 'cod' },
          { ...order, status: 'cancelled' },
          { ...order, isTest: true },
        ],
        orderEvents: [
          { kind: 'return', rto: true },
          { kind: 'return', rto: false },
          { kind: 'refund', rto: false },
        ],
      }),
    ).toEqual({ withMethod: 2, prepaid: 1, returns: 1, undelivered: 1 })
  })
})

const at = new Date('2026-12-18T08:00:00Z')
const msg = (id: string, sender = 'shopper', kind = 'text') => ({ id, sender, kind, createdAt: at })
const page = (ids: string[], hasMore: boolean) => ({
  messages: ids.map((id) => msg(id)),
  hasMore,
  cards: { products: {}, discounts: {} },
})
const idsOf = (p: { messages: { id: string }[] }) => p.messages.map((m) => m.id).join('')

describe('chat thread', () => {
  it('keeps older pages when a poll brings the newest', () => {
    const start = withNewest(undefined, page(['c', 'd'], true))
    const more = withOlder(start, page(['a', 'b'], false))
    const polled = withNewest(more, page(['d', 'e'], true))
    expect(idsOf(polled)).toBe('abcde')
    expect(polled.hasMore).toBe(false)
  })

  it('starts over rather than hide a gap', () => {
    const polled = withNewest(page(['a', 'b'], false), page(['x', 'y'], true))
    expect(idsOf(polled)).toBe('xy')
    expect(polled.hasMore).toBe(true)
  })

  it('is upside down, with a line per day and replies on their way at the bottom', () => {
    const items = threadItems([msg('a'), msg('b')], [{ clientId: 'k' }])
    expect(items.map((i) => i.kind)).toEqual(['outgoing', 'message', 'message', 'day'])
  })

  it('does not count notes and system lines as an answer', () => {
    const last = lastSpoken([msg('a'), msg('b', 'staff', 'note'), msg('c', 'system', 'system')])
    expect(last?.id).toBe('a')
  })

  it('words the times and what happened', () => {
    const now = new Date(at.getTime() + 3 * 3_600_000)
    expect(shortAgo(at, inboxCopy, now)).toBe('3h')
    expect(windowLeft(new Date(now.getTime() + 5.5 * 3_600_000), inboxCopy, now)).toBe(
      '5 h left to reply',
    )
    expect(windowLeft(at, inboxCopy, now)).toBeNull()
    expect(waitOf(6, inboxCopy)).toEqual({ n: 6, unit: 'min' })
    expect(waitOf(180, inboxCopy)).toEqual({ n: 3, unit: 'h' })
    expect(systemLine('system', { event: 'closed' }, inboxCopy)).toBe('Closed the chat')
    expect(systemLine('system', { event: 'unheard_of' }, inboxCopy)).toBe('')
  })
})

describe('replies on their way', () => {
  const list: Outgoing[] = queued([], { clientId: 'k1', conversationId: 'v1', body: 'Hi' })

  it('cannot go out again while one is on its way', () => {
    expect(canRetry(list, 'k1')).toBe(false)
    expect(canRetry(marked(list, 'k1', 'unsure'), 'k1')).toBe(true)
  })

  it('are hidden once the thread has them, so one reply never shows twice', () => {
    expect(waiting(list, 'v1', [])).toHaveLength(1)
    expect(waiting(list, 'v1', [{ clientId: 'k1' }])).toHaveLength(0)
    expect(waiting(list, 'v2', [])).toHaveLength(0)
  })
})
