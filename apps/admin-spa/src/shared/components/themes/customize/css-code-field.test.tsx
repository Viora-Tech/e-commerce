// @vitest-environment jsdom
import { fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'
import { describe, expect, it } from 'vitest'
import CssCodeField from './css-code-field'

let applied = ''
function Harness({ start }: { start: string }) {
  const [value, setValue] = useState(start)
  applied = value
  return (
    <CssCodeField
      label="Custom CSS"
      value={value}
      onChange={setValue}
      max={5000}
      draftKey="hero-1"
      nested
      note="Only styles this section."
    />
  )
}

const box = () => screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Custom CSS' })

describe('CssCodeField (frame 60)', () => {
  it('holds back CSS with a mistake, names the line, and keeps the text when reopened', () => {
    const { unmount } = render(<Harness start="h2 { color: red; }" />)
    const broken = 'h2 {\n  text-wrap: balance\n  color: #fff\n}'
    fireEvent.change(box(), { target: { value: broken } })
    expect(applied).toBe('h2 { color: red; }')
    // Nothing is called a mistake while it is being typed.
    expect(screen.getByRole('status').textContent).toBe('')
    fireEvent.blur(box())
    expect(screen.getByRole('status').textContent).toBe('Line 2: missing ; after "balance"')
    expect(box().getAttribute('aria-invalid')).toBe('true')
    unmount()
    render(<Harness start="h2 { color: red; }" />)
    expect(box().value).toBe(broken)
    const fixed = 'h2 {\n  text-wrap: balance;\n  color: #fff\n}'
    fireEvent.change(box(), { target: { value: fixed } })
    expect(applied).toBe(fixed)
    expect(screen.getByRole('status').textContent).toBe('')
  })
})
