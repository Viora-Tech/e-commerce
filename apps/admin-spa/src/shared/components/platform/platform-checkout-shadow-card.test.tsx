// @vitest-environment jsdom
import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { platformContent } from '@/data/platform'
import PlatformCheckoutShadowCard from './platform-checkout-shadow-card'

const at = '2027-01-02T10:00:00Z'

describe('PlatformCheckoutShadowCard', () => {
  it('shows each step with its counts, agreement and top differences', () => {
    render(
      <PlatformCheckoutShadowCard
        copy={platformContent}
        rows={[
          { path: 'place-order', reason: 'same:order', today: 3, week: 99, lastAt: at },
          { path: 'place-order', reason: 'differs:order', today: 1, week: 1, lastAt: at },
          {
            path: 'place-order:money.shippingPaise',
            reason: 'ts=0 rs=4900',
            today: 1,
            week: 1,
            lastAt: at,
          },
          { path: 'place-order', reason: 'timeout', today: 0, week: 2, lastAt: at },
          { path: 'page-plan', reason: 'same', today: 5, week: 50, lastAt: at },
          { path: 'pay-plan:retry', reason: 'asked', today: 0, week: 4, lastAt: at },
        ]}
      />,
    )
    const t = platformContent.checkoutShadow
    expect(screen.getByText(t.title)).toBeTruthy()
    expect(screen.getByText(t.steps['place-order'] as string)).toBeTruthy()
    expect(screen.getByText(t.payStep('retry'))).toBeTruthy()
    expect(screen.getByText(t.counts(99, 1))).toBeTruthy()
    expect(screen.getByText(t.counts(3, 1))).toBeTruthy()
    expect(screen.getByText(t.other(0, 2))).toBeTruthy()
    expect(screen.getByText('99%')).toBeTruthy()
    expect(screen.getByText('100%')).toBeTruthy()
    // Only skipped checks: nothing to agree on.
    expect(screen.getByText(t.notCompared)).toBeTruthy()
    expect(screen.getByText('money.shippingPaise')).toBeTruthy()
    expect(screen.getByText('ts=0 rs=4900')).toBeTruthy()
    expect(screen.getByText('timeout')).toBeTruthy()
    expect(screen.getAllByText(t.stepNumber('11'))).toHaveLength(1)
  })

  it('says so when there are no rows', () => {
    render(<PlatformCheckoutShadowCard copy={platformContent} rows={[]} />)
    expect(screen.getByText(platformContent.checkoutShadow.empty)).toBeTruthy()
  })
})
