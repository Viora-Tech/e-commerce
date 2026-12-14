// @vitest-environment jsdom
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { customizeContent } from '@/data/customize'
import MediaPanel from './media-panel'

const copy = customizeContent.panels

const media = vi.hoisted(() => ({ list: vi.fn() }))
vi.mock('@/lib/api-client', () => ({ api: { media } }))
vi.mock('next/image', () => ({
  default: ({ src }: { src: string }) => <span data-src={src} />,
}))

const FILE = {
  id: 'm1',
  url: 'https://cdn.example.com/hero-1.jpg',
  alt: null,
  key: 'store/hero-1.jpg',
  name: 'hero-1.jpg',
  contentType: 'image/jpeg',
  size: 1000,
  usedBy: 0,
}

beforeEach(() => {
  media.list.mockReset().mockResolvedValue({ items: [FILE], total: 1 })
})

describe('MediaPanel (frame 31)', () => {
  it("lists the store's pictures with their names, each opening its file page", async () => {
    render(<MediaPanel />)
    const link = await screen.findByTitle('hero-1.jpg')
    expect(link.getAttribute('href')).toBe('/content/files/m1')
    expect(media.list).toHaveBeenCalledWith(expect.objectContaining({ fileType: 'image' }))
    expect(screen.getByRole('button', { name: copy.mediaUpload })).toBeTruthy()
  })

  it('searches the files and says when nothing matches', async () => {
    const user = userEvent.setup()
    render(<MediaPanel />)
    await screen.findByTitle('hero-1.jpg')
    media.list.mockResolvedValue({ items: [], total: 0 })
    await user.type(screen.getByPlaceholderText(copy.mediaSearch), 'zzz')
    expect(await screen.findByText(copy.mediaNoMatch)).toBeTruthy()
    expect(media.list).toHaveBeenLastCalledWith(expect.objectContaining({ search: 'zzz' }))
  })
})
