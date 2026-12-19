// @vitest-environment jsdom
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { showAnswer } from './checkout-scroll'

const scrolled: string[] = []

/** An answer drawn at this height on a 800-high screen. */
function answer(id: string, top: number): void {
  const el = document.createElement('div')
  el.id = id
  el.getBoundingClientRect = () => ({ top, bottom: top + 60 }) as DOMRect
  el.scrollIntoView = () => void scrolled.push(id)
  document.body.append(el)
}

beforeEach(() => {
  vi.stubGlobal('innerHeight', 800)
  vi.stubGlobal('matchMedia', () => ({ matches: false }))
})
afterEach(() => {
  scrolled.length = 0
  document.body.replaceChildren()
  vi.unstubAllGlobals()
})

test('"Order again?" below the screen is scrolled to', () => {
  answer('checkout-repeat', 1100)
  showAnswer()
  expect(scrolled).toEqual(['checkout-repeat'])
})

test('a refusal above the screen is scrolled to', () => {
  answer('checkout-error', -300)
  showAnswer()
  expect(scrolled).toEqual(['checkout-error'])
})

test("an answer behind the phone's bottom bar counts as hidden", () => {
  answer('checkout-error', 700)
  showAnswer()
  expect(scrolled).toEqual(['checkout-error'])
})

test('an answer already on screen does not move the page', () => {
  answer('checkout-error', 300)
  showAnswer()
  expect(scrolled).toEqual([])
})

test('a sold-out item comes before the other answers', () => {
  answer('checkout-error', 1100)
  answer('checkout-sold-out', 1000)
  showAnswer()
  expect(scrolled).toEqual(['checkout-sold-out'])
})

test('no answer, nothing happens', () => {
  expect(() => showAnswer()).not.toThrow()
})
