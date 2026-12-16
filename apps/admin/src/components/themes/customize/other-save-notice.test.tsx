// @vitest-environment jsdom
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { describe, expect, it, vi } from 'vitest'
import OtherSaveNotice from './other-save-notice'

const keep = vi.fn(async () => true)
const reload = vi.fn(async () => undefined)

function Harness({ by, changes }: { by: string; changes: number }) {
  const [asking, setAsking] = useState(false)
  return (
    <OtherSaveNotice
      other={{ by, at: new Date(Date.now() - 125_000) }}
      me="Kuldeep"
      changes={changes}
      asking={asking}
      onAsking={setAsking}
      onKeepMine={keep}
      onReload={reload}
    />
  )
}

describe('OtherSaveNotice (frame 61)', () => {
  it('names the save and the changes, and asks once more before saving over it', async () => {
    render(<Harness by="Kuldeep" changes={3} />)
    expect(screen.getByRole('status').textContent).toContain(
      'Kuldeep saved this theme 2 min ago in another tab. You have 3 unsaved changes.',
    )
    await userEvent.click(screen.getByRole('button', { name: 'Keep mine' }))
    expect(keep).not.toHaveBeenCalled()
    await userEvent.click(await screen.findByRole('button', { name: 'Save mine' }))
    expect(keep).toHaveBeenCalledOnce()
  })

  it('says how many changes a reload drops', async () => {
    render(<Harness by="Asha" changes={1} />)
    await userEvent.click(screen.getByRole('button', { name: 'Reload' }))
    expect(await screen.findByText('Reload and lose 1 unsaved change?')).toBeTruthy()
    expect(reload).not.toHaveBeenCalled()
  })

  it('reloads at once with nothing to lose, and has no Keep mine', async () => {
    render(<Harness by="Asha" changes={0} />)
    expect(screen.queryByRole('button', { name: 'Keep mine' })).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: 'Reload' }))
    expect(reload).toHaveBeenCalledOnce()
  })
})
