import type { ThemeBundle } from '@commerce/core'
import { describe, expect, it } from 'vitest'
import { classAlternatives } from '../../../scripts/page-styles/selector-classes.mjs'
import { sheetName, sheetOf } from './address'
import { type PageStylesData, writeSheet, writeWholeSheet } from './filter'
import { ClassIndex, reachedThemeText } from './markup-words'
import { liquidIn, needsSectionFiles, typesIn } from './sections'

const data: PageStylesData = {
  version: 'v1',
  classes: ['flex', 'md:hidden', 'btn', 'btn--primary', 'hero'],
  always: [2],
  units: { shell: [0], 'type:Hero': [4] },
  bare: '',
  shared: [
    ':root{--a:1}',
    [[[2]], '.btn{a:b}'],
    [[[2, 3]], '.btn.btn--primary{c:d}'],
    {
      at: '@layer utilities',
      nodes: [
        [[[0]], '.flex{display:flex}'],
        { at: '@media (min-width:48rem)', nodes: [[[[1]], '.md\\:hidden{display:none}']] },
      ],
    },
  ],
  sections: [[[[4], [3]], '.hero,.btn--primary{e:f}']],
}

describe('a page stylesheet', () => {
  it('keeps the order, what is always needed, and only the classes on the page', () => {
    expect(writeSheet(data, { units: [0, 1], extra: [], sections: true })).toBe(
      ':root{--a:1}.btn{a:b}@layer utilities{.flex{display:flex}}.hero,.btn--primary{e:f}',
    )
  })

  it('takes classes found in markup, and leaves the section files out when asked', () => {
    expect(writeSheet(data, { units: [], extra: [1, 3], sections: false })).toBe(
      ':root{--a:1}.btn{a:b}.btn.btn--primary{c:d}@layer utilities{@media (min-width:48rem){.md\\:hidden{display:none}}}',
    )
  })

  it('whole means every rule', () => {
    expect(writeWholeSheet(data, true)).toContain('.hero,.btn--primary{e:f}')
    expect(writeWholeSheet(data, false)).not.toContain('.hero')
  })
})

describe('its address', () => {
  it('reads back as it was written', () => {
    const sheet = { units: [3, 40, 311], extra: [0, 1, 31, 32, 700, 5818], sections: true }
    expect(sheetOf(sheetName(sheet))).toEqual(sheet)
    const none = { units: [5], extra: [], sections: false }
    expect(sheetOf(sheetName(none))).toEqual(none)
  })

  it('asks for the whole stylesheet when it cannot be read', () => {
    expect(sheetOf('s-1.2-@@.css')).toEqual({ whole: true, sections: true })
    expect(sheetOf('../../etc/passwd')).toEqual({ whole: true, sections: true })
    expect(sheetOf(`s-1-${'B'.repeat(7000)}.css`)).toEqual({ whole: true, sections: true })
    expect(sheetOf(sheetName({ whole: true, sections: false }))).toEqual({
      whole: true,
      sections: false,
    })
  })
})

describe('what a selector needs', () => {
  it.each([
    ['.a.b>.c', [['a', 'b', 'c']]],
    ['.a,h1', [[]]],
    ['.a,.b .c', [['a'], ['b', 'c']]],
    ['.a:not(.b)', [['a']]],
    ['.md\\:p-\\[1\\.5rem\\]:hover', [['md:p-[1.5rem]']]],
    [':root', [[]]],
  ])('%s', (selector, needs) => {
    expect(classAlternatives(selector)).toEqual(needs)
  })
})

describe('the sections on a page', () => {
  it('finds nested ones and the ones only in a type’s starting settings', () => {
    const content = [{ type: 'Group', props: { items: [{ type: 'Text', props: {} }] } }]
    const defaults = (type: string) =>
      type === 'Text' ? { icon: [{ type: 'Icon', props: {} }] } : undefined
    expect([...typesIn(content, defaults)]).toEqual(['Group', 'Text', 'Icon'])
  })

  it('an imported theme page with only main and Liquid sections has no section files', () => {
    expect(needsSectionFiles(['LiquidSection', 'MainProduct', 'RecentlyViewed'])).toBe(false)
    expect(needsSectionFiles(['LiquidSection', 'HeroCarousel'])).toBe(true)
  })

  it('names an imported section’s files and reads its text settings', () => {
    const content = [
      {
        type: 'LiquidSection',
        props: { sectionType: 'hero', settings: { align: 'left' }, blocks: [{ type: '_tab' }] },
      },
      { type: 'Text', props: { text: 'ours' } },
    ]
    const { names, settings } = liquidIn(content)
    expect([...names]).toEqual(expect.arrayContaining(['hero', '_tab']))
    expect(settings).toContain('left')
    expect(settings).not.toContain('ours')
  })
})

describe('the classes an imported theme names', () => {
  const index = new ClassIndex(['btn', 'btn--primary', 'bar--fade', 'bar--slide', 'social', 'on'])
  const found = (text: string) =>
    [...index.inSource(text)].sort((a, b) => a - b).map((i) => index.nameOf(i))

  it.each([
    ['<a class="btn btn--primary">', ['btn', 'btn--primary']],
    ['<a class="bar--{{ mode }}">', ['bar--fade', 'bar--slide']],
    ["{% assign c = c | append: ' bar--' | append: mode %}", ['bar--fade', 'bar--slide']],
    ['<ul class="{{ class | default: \'social\' }}">', ['social']],
    ["el.classList.toggle('on')", ['on']],
    ['<a class="buttons">', []],
  ])('%s', (text, names) => {
    expect(found(text)).toEqual(names)
  })

  it('follows snippets, scripts and fetched sections, but not styles and comments', () => {
    const bundle = {
      layout: "{% section 'drawer' %}",
      sections: new Map([
        ['hero', { source: "{% render 'card', size: 1 %}<style>.styled{}</style>", schema: null }],
        ['drawer', { source: '<script src="{{ \'cart.js\' | asset_url }}">', schema: null }],
        ['fetched', { source: 'FETCHED', schema: { class: 'WRAPPER' } }],
        ['elsewhere', { source: 'ELSEWHERE', schema: null }],
      ]),
      blocks: new Map(),
      snippets: new Map([['card', "CARD {% comment %} {% render 'elsewhere' %} {% endcomment %}"]]),
      assets: new Map([['cart.js', 'sum']]),
      assetText: () => "SCRIPT fetch('/?section_id=x'); sections: 'a,fetched'",
    } as unknown as ThemeBundle
    const text = reachedThemeText(bundle, ['hero'])
    for (const word of ['CARD', 'SCRIPT', 'FETCHED', 'WRAPPER']) expect(text).toContain(word)
    for (const word of ['styled', 'ELSEWHERE']) expect(text).not.toContain(word)
  })
})
