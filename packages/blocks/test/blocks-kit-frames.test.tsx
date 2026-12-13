import type { ComponentConfig } from '@puckeditor/core'
import type { ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { fieldName } from '../src/components/blocks-kit/kit-form-field'
import { createBlocksConfig } from '../src/puck-config'

type Components = Record<string, ComponentConfig | undefined>
const components = () => createBlocksConfig(async () => [], {}).components as unknown as Components
const slot = (html: string) => (p?: { className?: string }) => (
  <div className={p?.className}>{html}</div>
)
const draw = (type: string, props: Record<string, unknown> = {}) => {
  const config = components()[type]
  if (!config?.render) throw new Error(`no ${type}`)
  const Render = config.render as (p: Record<string, unknown>) => ReactNode
  return renderToStaticMarkup(Render({ ...config.defaultProps, id: 'b1', ...props }))
}
const editing = { puck: { isEditing: true } }

describe('kit frames', () => {
  it('posts a form to the Forms app with the spam trap, and not from the editor', () => {
    const html = draw('KitForm', { content: slot('fields') })
    expect(html).toContain('action="/theme-actions/contact"')
    expect(html).toContain('name="contact_website"')
    expect(html).toContain('>Send</button>')
    expect(draw('KitForm', { ...editing, content: slot('f') })).not.toContain('action=')
  })

  it('names fields the way the Forms app reads them', () => {
    expect(fieldName('email', 'Your email')).toBe('contact[email]')
    expect(fieldName('message', 'Tell us')).toBe('contact[body]')
    expect(fieldName('other', 'Mouse [size]')).toBe('contact[Mouse size]')
    const select = draw('KitFormField', {
      kind: 'other',
      input: 'select',
      label: 'Grip',
      options: 'Palm\nClaw',
    })
    expect(select).toContain('name="contact[Grip]"')
    expect(select).toContain('<option value="Claw">Claw</option>')
    expect(draw('KitFormField', { kind: 'phone', label: 'Phone' })).toContain('type="tel"')
  })

  it('keeps a pop-up hidden on the page until its trigger, and open in the editor', () => {
    const live = draw('KitPopup', { content: slot('offer') })
    expect(live).toContain('data-kit-popup=""')
    expect(live).toMatch(/<div[^>]*hidden=""/)
    expect(live).toContain('aria-label="Close"')
    const edit = draw('KitPopup', { ...editing, content: slot('offer') })
    expect(edit).not.toContain('data-kit-popup')
    expect(edit).toContain('opens on the page after')
  })

  it('pins a sticky bar on the page and sets it in place in the editor', () => {
    const live = draw('KitSticky', { content: slot('bar'), show: 'always' })
    expect(live).toContain('fixed')
    expect(live).toContain('md:hidden')
    expect(draw('KitSticky', { ...editing, content: slot('bar') })).not.toContain('fixed')
  })
})
