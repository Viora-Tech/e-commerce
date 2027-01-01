// @vitest-environment jsdom
import { act } from '@testing-library/react'
import { hydrateRoot } from 'react-dom/client'
import { renderToString } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import CountryPicker from './country-picker'

// Country names come from Intl.DisplayNames, whose ICU data differs between Node and each
// browser ("Hong Kong SAR China" against "Hong Kong"). Settings → Shipping → Create shipping zone
// server-rendered the list and failed hydration (React #418, local test 2 Dec 2026).
describe('CountryPicker', () => {
  const picker = (
    <CountryPicker id="c" value={['HK']} taken={{}} invalid={false} onChange={vi.fn()} />
  )

  it('server-renders no country names, so the browser’s names never mismatch', () => {
    const html = renderToString(picker)
    expect(html).not.toMatch(/Hong Kong|Afghanistan|India/)
  })

  it('shows the names once hydrated, without a hydration error', async () => {
    const container = document.createElement('div')
    container.innerHTML = renderToString(picker)
    document.body.append(container)
    const errors: unknown[] = []
    await act(async () => {
      hydrateRoot(container, picker, { onRecoverableError: (e) => errors.push(e) })
    })
    expect(errors).toEqual([])
    expect(container.textContent).toContain('Afghanistan')
    expect(container.textContent).toContain('Hong Kong')
  })
})
