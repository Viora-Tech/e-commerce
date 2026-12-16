// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { BACK_MS, useConnection } from './use-connection'

describe('useConnection', () => {
  beforeEach(() => void vi.useFakeTimers())
  afterEach(() => void vi.useRealTimers())

  it('says offline, then back for three seconds, and runs onBack once', () => {
    const onBack = vi.fn()
    const { result } = renderHook(() => useConnection(onBack))
    expect(result.current).toBe('online')
    act(() => void window.dispatchEvent(new Event('offline')))
    expect(result.current).toBe('offline')
    act(() => void window.dispatchEvent(new Event('online')))
    expect(result.current).toBe('back')
    expect(onBack).toHaveBeenCalledOnce()
    act(() => void vi.advanceTimersByTime(BACK_MS))
    expect(result.current).toBe('online')
  })
})
