// @vitest-environment jsdom
import { fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { customizeContent } from '@/data/customize'
import EditorLeaveDialog from './editor-leave-dialog'

const copy = customizeContent.bar.leave
const push = vi.fn()
vi.mock('next/navigation', () => ({ useRouter: () => ({ push }) }))

beforeEach(() => push.mockReset())

function setup(dirty: boolean) {
  const onSave = vi.fn().mockResolvedValue(true)
  const onDiscard = vi.fn()
  render(
    <>
      <a href="/online-store/themes">Back</a>
      <EditorLeaveDialog dirty={dirty} live={false} onSave={onSave} onDiscard={onDiscard} />
    </>,
  )
  return { onSave, onDiscard, user: userEvent.setup() }
}

describe('EditorLeaveDialog (frame 21)', () => {
  it('lets a link go when nothing is unsaved', () => {
    setup(false)
    fireEvent.click(screen.getByText('Back'))
    expect(screen.queryByRole('alertdialog')).toBeNull()
  })

  it('asks before leaving with unsaved changes; Keep editing stays', async () => {
    const { user } = setup(true)
    fireEvent.click(screen.getByText('Back'))
    expect(await screen.findByText(copy.title)).toBeTruthy()
    await user.click(screen.getByRole('button', { name: copy.keep }))
    expect(push).not.toHaveBeenCalled()
  })

  it('saves, then leaves', async () => {
    const { onSave, user } = setup(true)
    fireEvent.click(screen.getByText('Back'))
    await user.click(await screen.findByRole('button', { name: copy.save }))
    expect(onSave).toHaveBeenCalled()
    expect(push).toHaveBeenCalledWith('/online-store/themes')
  })

  it('discards, then leaves', async () => {
    const { onDiscard, user } = setup(true)
    fireEvent.click(screen.getByText('Back'))
    await user.click(await screen.findByRole('button', { name: copy.discard }))
    expect(onDiscard).toHaveBeenCalled()
    expect(push).toHaveBeenCalledWith('/online-store/themes')
  })
})
