// @vitest-environment jsdom
import { fireEvent, render, screen } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { customizeContent } from '@/data/customize'
import FocalPointDialog from './focal-point-dialog'

const copy = customizeContent.image

it('says so when the picture file is missing, and has nothing to save', () => {
  render(
    <FocalPointDialog url="/gone.jpg" alt="" focal={null} onClose={vi.fn()} onSave={vi.fn()} />,
  )
  expect(screen.queryByText(copy.focalMissing)).toBeNull()
  fireEvent.error(document.querySelector('figure img') as HTMLImageElement)
  expect(screen.getByRole('alert').textContent).toContain(copy.focalMissing)
  expect(screen.getByRole<HTMLButtonElement>('button', { name: copy.focalSave }).disabled).toBe(
    true,
  )
  expect(document.querySelector('figure')).toBeNull()
})
