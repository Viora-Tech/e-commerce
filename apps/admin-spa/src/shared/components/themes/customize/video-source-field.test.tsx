// @vitest-environment jsdom
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import VideoSourceField from './video-source-field'

const media = vi.hoisted(() => ({ videoLink: vi.fn() }))
vi.mock('@/lib/api-client', () => ({ api: { media } }))
vi.mock('@/components/media/media-pick-dialog', () => ({ default: () => null }))

let latest = ''
function Harness({ start = '', kind = 'embed' }: { start?: string; kind?: 'embed' | 'file' }) {
  const [value, setValue] = useState(start)
  latest = value
  return <VideoSourceField label="Video" kind={kind} value={value} onChange={setValue} />
}

beforeEach(() => {
  media.videoLink.mockReset().mockResolvedValue(null)
})

describe('VideoSourceField', () => {
  it('opens on Link for a YouTube address and shows its title and length', async () => {
    media.videoLink.mockResolvedValue({ title: 'First look', thumbnail: null, seconds: 102 })
    render(<Harness start="https://youtu.be/dQw4w9WgXcQ" />)
    expect(screen.getByRole('radio', { name: 'Link' })).toHaveProperty('ariaChecked', 'true')
    expect(await screen.findByText('First look (1:42)')).toBeTruthy()
    expect(media.videoLink).toHaveBeenCalledWith({ provider: 'youtube', id: 'dQw4w9WgXcQ' })
  })

  it('opens on Upload for a file, with its name, and can remove it', async () => {
    render(<Harness start="https://cdn.x/claw.mp4" />)
    expect(screen.getByText('claw.mp4')).toBeTruthy()
    await userEvent.click(screen.getByRole('button', { name: 'Video actions' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Remove' }))
    expect(latest).toBe('')
  })

  it('stays on Link while a file address is typed', async () => {
    render(<Harness />)
    await userEvent.click(screen.getByRole('radio', { name: 'Link' }))
    await userEvent.type(screen.getByLabelText('Video link'), 'https://cdn.x/a.mp4')
    expect(latest).toBe('https://cdn.x/a.mp4')
    expect(screen.getByRole('radio', { name: 'Link' })).toHaveProperty('ariaChecked', 'true')
  })

  it('says a background video takes files only', () => {
    render(<Harness kind="file" start="https://vimeo.com/123" />)
    expect(screen.getByText(/plays a video file only/)).toBeTruthy()
    expect(media.videoLink).not.toHaveBeenCalled()
  })
})
