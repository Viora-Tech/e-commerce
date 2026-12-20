// @vitest-environment jsdom
import { fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import DateField from './date-field'

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-20T06:00:00Z') })
})
afterEach(() => {
  vi.useRealTimers()
})

const years = () =>
  [...(screen.getByLabelText('Choose the Year') as HTMLSelectElement).options].map((o) => o.value)

it('picks a day next year in December', async () => {
  const onChange = vi.fn()
  render(<DateField value="" onChange={onChange} aria-label="Ship date" />)
  fireEvent.click(screen.getByRole('button', { name: 'Ship date' }))
  fireEvent.click(await screen.findByRole('button', { name: /next month/i }))
  fireEvent.click(screen.getByRole('button', { name: /January 31st, 2027/ }))
  expect(onChange).toHaveBeenCalledWith('2027-01-31')
})

it('stops at the latest day when there is one', async () => {
  render(<DateField value="" max="2026-12-20" onChange={vi.fn()} aria-label="Paid on" />)
  fireEvent.click(screen.getByRole('button', { name: 'Paid on' }))
  await screen.findByLabelText('Choose the Year')
  expect(years().at(-1)).toBe('2026')
})
