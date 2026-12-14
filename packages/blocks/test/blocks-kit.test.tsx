import type { ComponentConfig } from '@puckeditor/core'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import {
  cutoffAt,
  deadlineAt,
  shortTime,
  timeLeft,
} from '../src/components/blocks-kit/countdown-time'
import { BLOCKS_THEME_PACK, createBlocksConfig, sectionCategories } from '../src/puck-config'
import { BLOCKS_KIT_SECTIONS } from '../src/sections/blocks-kit'
import { BLOCKS_IN_GROUPS } from '../src/sections/blocks-theme'

type Components = Record<string, ComponentConfig | undefined>
const components = () => createBlocksConfig(async () => [], {}).components as unknown as Components

const draw = (type: string, props: Record<string, unknown> = {}) => {
  const config = components()[type]
  if (!config?.render) throw new Error(`no ${type}`)
  const Render = config.render as (p: Record<string, unknown>) => React.ReactNode
  return renderToStaticMarkup(Render({ ...config.defaultProps, id: 'b1', ...props }))
}
const editing = { puck: { isEditing: true } }

const UNITS = { d: 'd', h: 'h', m: 'm', s: 's' }

describe('countdown arithmetic', () => {
  it('runs to today’s cut-off in the store’s time zone, then stops', () => {
    // 05:30 UTC is 11:00 in India: one hour to a 12:00 cut-off.
    const now = Date.UTC(2026, 11, 13, 5, 30)
    expect(cutoffAt(now, 12, 'Asia/Kolkata')).toBe(Date.UTC(2026, 11, 13, 6, 30))
    // 07:00 UTC is 12:30 in India: past the cut-off.
    expect(cutoffAt(Date.UTC(2026, 11, 13, 7, 0), 12)).toBeNull()
  })

  it('splits the time left and writes the two largest parts', () => {
    const left = timeLeft(0, ((2 * 24 + 4) * 3600 + 5 * 60 + 9) * 1000)
    expect(left).toEqual({ days: 2, hours: 4, minutes: 5, seconds: 9 })
    expect(left && shortTime(left, UNITS)).toBe('2d 4h')
    expect(shortTime({ days: 0, hours: 0, minutes: 3, seconds: 7 }, UNITS)).toBe('3m 07s')
    expect(timeLeft(10, 5)).toBeNull()
  })

  it('reads a deadline, or none for blank or broken text', () => {
    expect(deadlineAt('2026-12-31T18:00+05:30')).toBe(Date.UTC(2026, 11, 31, 12, 30))
    expect(deadlineAt('')).toBeNull()
    expect(deadlineAt('soon')).toBeNull()
  })
})

describe('kit blocks', () => {
  it('sit in every Blocks group and come with the Blocks pack only', () => {
    for (const type of BLOCKS_KIT_SECTIONS) {
      expect(BLOCKS_IN_GROUPS).toContain(type)
      expect(components()[type]?.label).toBeTruthy()
    }
    const off = sectionCategories([]).blocksTheme
    expect(off).toBeUndefined()
    const on = sectionCategories([BLOCKS_THEME_PACK]).blocksTheme?.components ?? []
    expect(on).toEqual(expect.arrayContaining([...BLOCKS_KIT_SECTIONS]))
  })

  it('draws a muted looping video with a phone source and its poster', () => {
    const html = draw('KitVideo', {
      src: '/v/hero.mp4',
      mobileSrc: '/v/hero-phone.mp4',
      poster: { url: '/p.jpg', alt: 'Hero' },
    })
    expect(html).toContain('data-block-id="b1"')
    expect(html).toContain('autoPlay=""')
    expect(html).toContain('<source src="/v/hero-phone.mp4" media="(max-width: 749px)"/>')
    expect(html).toContain('poster="/p.jpg"')
  })

  it('draws no video for a missing or unsafe address', () => {
    expect(draw('KitVideo', { src: '' })).toBe('')
    expect(draw('KitVideo', { src: 'javascript:alert(1)' })).toBe('')
  })

  it('shows a sample time and a picture frame in the editor, never nothing', () => {
    const countdown = draw('KitCountdown', { ...editing, mode: 'deadline', deadline: '' })
    expect(countdown).toContain('2h 14m')
    const empty = draw('KitVideo', { ...editing, src: '' })
    expect(empty).toContain('data-block-id="b1"')
    expect(empty).toContain('Pick a video file')
    const poster = draw('KitVideo', { ...editing, src: '', poster: { url: '/p.jpg', alt: '' } })
    expect(poster).toContain('<img')
  })

  it('draws only the placeholder on the live page server (the browser decides)', () => {
    expect(draw('KitCountdown', { mode: 'deadline', deadline: '2000-01-01T00:00Z' })).toContain('…')
  })

  it('offers the cut-off as a time of day', () => {
    const fields = (components().KitCountdown?.fields ?? {}) as Record<
      string,
      { options?: { label: string }[] }
    >
    const field = fields.cutoffHour
    expect(field?.options?.[12]?.label).toBe('12:00')
    expect(Object.keys(components().KitCountdown?.fields ?? {})).not.toContain('offsetMinutes')
  })

  it('shows the countdown text with a placeholder until the page is live', () => {
    const html = draw('KitCountdown')
    expect(html).toContain('data-block-id="b1"')
    expect(html).toContain('…')
  })

  it('draws the strip look small and bold, soft once passed', () => {
    const html = draw('KitCountdown', { look: 'strip', before: 'Ships soon', after: 'Ships soon' })
    expect(html).toContain('data-state="before"')
    expect(html).toContain('font-semibold')
    expect(html).toContain('data-[state=after]:text-(--muted-foreground)')
    expect(draw('KitCountdown')).not.toContain('font-semibold')
  })
})
