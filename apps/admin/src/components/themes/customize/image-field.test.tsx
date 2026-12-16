// @vitest-environment jsdom
import { act, fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { customizeContent } from '@/data/customize'
import ImageField from './image-field'

const upload = vi.hoisted(() => ({ uploadFile: vi.fn(), rejectReason: vi.fn(() => null) }))
vi.mock('@/lib/upload', () => upload)
const picked = vi.hoisted(() => ({ next: null as { url: string; alt: string | null } | null }))
vi.mock('@/components/media/media-pick-dialog', () => ({
  default: ({ onPick }: { onPick: (m: unknown) => void }) => (
    <button type="button" onClick={() => onPick(picked.next)}>
      pick
    </button>
  ),
}))
vi.mock('sonner', () => ({ toast: { error: vi.fn() } }))

const copy = customizeContent.image
let latest: Record<string, unknown> = {}

function Harness({ start = {} }: { start?: Record<string, unknown> }) {
  const [value, setValue] = useState<unknown>(start)
  latest = value as Record<string, unknown>
  return <ImageField value={value} onChange={setValue} />
}

beforeEach(() => {
  upload.uploadFile.mockReset()
  latest = {}
})

describe('ImageField drop upload', () => {
  it('keeps alt text typed while the dropped picture uploads', async () => {
    let finish: (v: { url: string; alt: string | null }) => void = () => undefined
    upload.uploadFile.mockReturnValue(
      new Promise((r) => {
        finish = r
      }),
    )
    render(<Harness />)
    const file = new File(['x'], 'pad.png', { type: 'image/png' })
    const target = screen.getByText(copy.dropHint).closest('div.relative') as HTMLElement
    await act(async () => {
      fireEvent.drop(target, { dataTransfer: { files: [file] } })
    })
    fireEvent.change(screen.getByLabelText(copy.alt), { target: { value: 'Blue glass pad' } })
    await act(async () => finish({ url: 'https://cdn.x/pad.webp', alt: null }))
    expect(latest).toMatchObject({ url: 'https://cdn.x/pad.webp', alt: 'Blue glass pad' })
  })
})

describe('ImageField replace', () => {
  const old = { url: 'https://cdn.x/old.webp', alt: 'Red pad on a desk' }

  it("takes the new picture's own alt text", () => {
    picked.next = { url: 'https://cdn.x/new.webp', alt: 'Blue pad' }
    render(<Harness start={old} />)
    fireEvent.click(screen.getByText('pick'))
    expect(latest).toMatchObject({ url: 'https://cdn.x/new.webp', alt: 'Blue pad' })
  })

  it('leaves alt empty when the new picture has none', () => {
    picked.next = { url: 'https://cdn.x/new.webp', alt: null }
    render(<Harness start={old} />)
    fireEvent.click(screen.getByText('pick'))
    expect(latest).toMatchObject({ url: 'https://cdn.x/new.webp', alt: '' })
  })
})

describe('ImageField menu', () => {
  const filled = { url: 'https://cdn.x/a.webp', alt: 'Red pad', focal: { x: 30, y: 60 } }
  const choose = async (name: string) => {
    const user = userEvent.setup()
    await user.click(screen.getByRole('button', { name: copy.more }))
    await user.click(await screen.findByRole('menuitem', { name }))
    return user
  }

  it('has no alt box until there is a picture', () => {
    render(<Harness />)
    expect(screen.queryByLabelText(copy.alt)).toBeNull()
    expect(screen.getByRole('button', { name: copy.select })).toBeTruthy()
  })

  it('moves the focal point in its dialog and keeps it only on Save', async () => {
    render(<Harness start={filled} />)
    let user = await choose(copy.focal)
    const ring = () => screen.getByRole('button', { name: /Focal point at/ })
    ring().focus()
    await user.keyboard('{ArrowRight}')
    expect(latest.focal).toEqual({ x: 30, y: 60 })
    await user.click(screen.getByRole('button', { name: copy.focalCancel }))
    expect(latest.focal).toEqual({ x: 30, y: 60 })

    user = await choose(copy.focal)
    ring().focus()
    await user.keyboard('{ArrowRight}')
    await user.click(screen.getByRole('button', { name: copy.focalSave }))
    expect(latest.focal).toEqual({ x: 35, y: 60 })
  })

  it('back to the centre drops the focal point', async () => {
    render(<Harness start={filled} />)
    const user = await choose(copy.focal)
    await user.click(screen.getByRole('button', { name: copy.focalReset }))
    await user.click(screen.getByRole('button', { name: copy.focalSave }))
    expect(latest).toEqual({ url: filled.url, alt: 'Red pad' })
  })

  it('Alt text puts the cursor in the alt box', async () => {
    render(<Harness start={filled} />)
    await choose(copy.alt)
    await vi.waitFor(() => expect(document.activeElement).toBe(screen.getByLabelText(copy.alt)))
  })
})
