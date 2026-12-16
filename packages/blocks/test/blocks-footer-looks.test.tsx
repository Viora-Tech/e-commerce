import type { ComponentConfig } from '@puckeditor/core'
import type { ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { createBlocksConfig } from '../src/puck-config'
import { cookieBannerSettings } from '../src/sections/zero-drift/cookie-banner'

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
    <Render {...config.defaultProps} id="b1" content={slot} puck={{ metadata: {} }} {...props} />,
  )
}
const LINKS = {
  title: 'Help',
  links: [
    { label: 'Contact', href: '/contact' },
    { label: 'Cookie settings', href: '#cookie-settings' },
  ],
}

/** Settings added for the Waimers footer: what each turns on; blocks saved before have none. */
const ADDED: [type: string, setting: string, value: unknown, draws: string, base?: object][] = [
  ['BlocksMenu', 'bright', true, 'opacity-[0.86]', { resolved: LINKS }],
  ['BlocksMenu', 'tallLinks', true, 'max-md:min-h-11', { resolved: LINKS }],
  ['BlocksIcon', 'muted', true, 'text-(--muted-foreground)'],
  [
    'BlocksGroup',
    'phoneBottomPadding',
    48,
    'max-md:pb-(--bk-phone-bottom)!',
    { phonePadding: 11, padding: 20 },
  ],
  ['MobileDock', 'tight', true, 'mobile-dock--tight'],
  ['SignupPopup', 'placeholder', 'Enter your email', 'Enter your email'],
]

describe('Looks added for the Waimers footer', () => {
  it.each(ADDED)(
    '%s: %s has no default and draws its look',
    (type, setting, value, draws, base) => {
      expect(components[type]?.fields).toHaveProperty(setting)
      expect(components[type]?.defaultProps).not.toHaveProperty(setting)
      expect(draw(type, { ...base })).not.toContain(draws)
      expect(draw(type, { ...base, [setting]: value })).toContain(draws)
    },
  )

  it('leaves the cookie link out of a menu only when asked', () => {
    expect(draw('BlocksMenu', { resolved: LINKS })).toContain('#cookie-settings')
    const without = draw('BlocksMenu', { resolved: LINKS, noCookieLink: true })
    expect(without).not.toContain('#cookie-settings')
    expect(without).toContain('/contact')
  })

  it('draws a logo for a payment method we have one for, its name for the others', () => {
    const methods = [{ label: 'UPI' }, { label: 'Mastercard' }, { label: 'COD' }]
    const marks = draw('BlocksPaymentIcons', { methods, look: 'marks' })
    expect(marks.match(/<svg/g)).toHaveLength(2)
    expect(marks).toContain('<span class="sr-only">UPI</span>')
    expect(marks).toContain('>COD</li>')
    expect(draw('BlocksPaymentIcons', { methods })).not.toContain('<svg')
  })

  it('keeps the cookie banner as it was until its new looks are picked', () => {
    const keys = ['noHeading', 'flush', 'solidAccept']
    for (const key of keys) {
      expect(cookieBannerSettings({})).not.toHaveProperty(key)
      expect(cookieBannerSettings({ [key]: true })).toHaveProperty(key, true)
    }
  })
})
