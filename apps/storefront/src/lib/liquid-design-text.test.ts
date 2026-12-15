// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import { patchText, textPairs } from './liquid-design-text'

const section = (html: string) => {
  const el = document.createElement('div')
  el.innerHTML = html
  return el
}

describe('textPairs', () => {
  it('pairs a plain value whole', () => {
    expect(textPairs(document, 'Summer sale', 'Summer sales')).toEqual([
      ['Summer sale', 'Summer sales'],
    ])
    expect(textPairs(document, 'Same', 'Same')).toEqual([])
  })

  it('pairs the changed text nodes of rich text with the same tags', () => {
    expect(textPairs(document, '<p>Hello <b>you</b></p>', '<p>Hello <b>there</b></p>')).toEqual([
      ['you', 'there'],
    ])
  })

  it('gives nothing when the tags changed', () => {
    expect(textPairs(document, '<p>Hello</p>', '<p><b>Hello</b></p>')).toEqual([])
    expect(textPairs(document, '<p>One</p>', '<p>One</p><p>Two</p>')).toEqual([])
  })
})

describe('patchText', () => {
  it('changes the one node holding the words, keeping its spaces', () => {
    const el = section('<h2> Summer sale </h2><p>Shop now</p>')
    expect(patchText(el, 'Summer sale', 'Winter sale')).toBe(true)
    expect(el.innerHTML).toBe('<h2> Winter sale </h2><p>Shop now</p>')
  })

  it('leaves the page alone when the words are ambiguous, missing or too short', () => {
    const el = section('<h2>Shop</h2><a>Shop</a><p>x</p>')
    expect(patchText(el, 'Shop', 'Buy')).toBe(false)
    expect(patchText(el, 'Nowhere', 'Here')).toBe(false)
    expect(patchText(el, 'x', 'y')).toBe(false)
    expect(el.innerHTML).toBe('<h2>Shop</h2><a>Shop</a><p>x</p>')
  })
})
