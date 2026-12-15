// @vitest-environment jsdom
import { act, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { customizeContent } from '@/data/customize'
import EditorLoading from './editor-loading'

const copy = customizeContent.loading

vi.mock('@/components/layout/link', () => ({
  default: ({ children }: { children: React.ReactNode }) => <span>{children}</span>,
}))

afterEach(() => {
  vi.useRealTimers()
})

describe('EditorLoading (frame 37)', () => {
  it('names the store, then offers Reload after 10 s', () => {
    vi.useFakeTimers()
    render(<EditorLoading storeName="Waimers" state="loading" onRetry={vi.fn()} />)
    expect(screen.getByRole('status').textContent).toBe(copy.message('Waimers'))
    act(() => {
      vi.advanceTimersByTime(10_000)
    })
    expect(screen.getByRole('status').textContent).toContain(copy.still)
    expect(screen.getByRole('button', { name: copy.reload })).toBeTruthy()
  })
})
