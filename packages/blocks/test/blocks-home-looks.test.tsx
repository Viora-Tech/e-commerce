import type { ComponentConfig } from '@puckeditor/core'
import type { ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { createBlocksConfig } from '../src/puck-config'

const components = createBlocksConfig(async () => [], {}).components as unknown as Record<
  string,
  ComponentConfig | undefined
>
const slot = (p?: { className?: string }) => <div className={p?.className}>inside</div>
const draw = (type: string, props: Record<string, unknown> = {}) => {
  const config = components[type]
  if (!config?.render) throw new Error(`no ${type}`)
  const Render = config.render as (p: Record<string, unknown>) => ReactNode
  return renderToStaticMarkup(
    Render({ ...config.defaultProps, id: 'b1', content: slot, ...props }) as never,
  )
}

const LINKS = [{ platform: 'instagram', url: 'https://example.com' }]

/** Settings added for the Waimers home page: what each turns on, and that blocks saved before it have none. */
const ADDED: [type: string, setting: string, value: unknown, draws: string, base?: object][] = [
  ['KitMosaic', 'black', true, 'bg-black'],
  ['KitOrbit', 'phoneGrid', true, 'max-md:grid-cols-3'],
  ['KitUnboxBox', 'grey', true, '--box-0:#ececf1'],
  ['KitSocialPost', 'lift', true, 'motion-safe:hover:-translate-y-1', { image: { url: '/a.jpg' } }],
  ['BlocksDivider', 'strong', true, '18%'],
  ['BlocksSocialIcons', 'square', true, 'rounded-(--radius)', { circles: true, links: LINKS }],
  ['BlocksGroup', 'phoneWide', true, 'max-md:max-w-none!'],
]

describe('Looks added for the Waimers home page', () => {
  it.each(ADDED)(
    '%s: %s has no default and draws its look',
    (type, setting, value, draws, base) => {
      expect(components[type]?.fields).toHaveProperty(setting)
      expect(components[type]?.defaultProps).not.toHaveProperty(setting)
      expect(draw(type, { ...base })).not.toContain(draws)
      expect(draw(type, { ...base, [setting]: value })).toContain(draws)
    },
  )

  it('splits the huge rating into the number and the rest, read out once', () => {
    const rating = { source: 'fixed', rating: 4.9, count: 12, size: 'huge' }
    const number = draw('KitRating', { ...rating, part: 'number' })
    const stars = draw('KitRating', { ...rating, part: 'stars' })
    expect(number).toContain('4.9')
    expect(number).not.toContain('★')
    expect(number).toContain('role="img"')
    expect(stars).toContain('★')
    expect(stars).toContain('12')
    expect(stars).not.toContain('role="img"')
  })

  it('keeps only the lines between rows when a lined grid has a gap on a phone', () => {
    const lined = { lines: true, phoneColumns: '2', gap: 0 }
    expect(draw('BlocksGrid', lined)).not.toContain('max-md:[&amp;&gt;*]:border-l-0!')
    expect(draw('BlocksGrid', { ...lined, phoneGap: 16 })).toContain(
      'max-md:[&amp;&gt;*]:border-l-0!',
    )
  })
})
