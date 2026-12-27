// @vitest-environment jsdom
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import SectionBoxField from './section-box-field'

const props = { id: 'bar', paddingTop: 10, paddingBottom: 12, colours: { background: '' } }
const section = { type: 'BlocksAnnouncementBar', props }
const patch = vi.fn()
const api = {
  selected: section,
  components: {
    BlocksAnnouncementBar: { fields: { paddingTop: { max: 240 } }, defaultProps: {} },
  },
  patch,
}
vi.mock('@/components/media/media-pick-dialog', () => ({ default: () => null }))
vi.mock('@/lib/selected-block', async (original) => ({
  ...(await original<typeof import('@/lib/selected-block')>()),
  useSelectedBlock: () => api,
}))

beforeEach(() => patch.mockReset())

/** The section's settings after the last edit (the field sends only what changed). */
const savedProps = () => ({ ...props, ...patch.mock.calls.at(-1)?.[0] })

describe('SectionBoxField', () => {
  it('changes one screen size and keeps the saved number on the others', async () => {
    const user = userEvent.setup()
    render(<SectionBoxField box="padding" />)
    await user.click(screen.getByRole('radio', { name: 'Mobile' }))
    const box = screen.getAllByRole('textbox')[0] as HTMLInputElement
    await user.clear(box)
    await user.type(box, '4{Enter}')
    expect(savedProps().paddingTop).toEqual({ mobile: 4, tablet: 10, desktop: 10 })
    expect(savedProps().paddingBottom).toBe(12)
  })

  it('offers no theme colours, which a Blocks section cannot keep by name', async () => {
    const user = userEvent.setup()
    render(<SectionBoxField box="background" />)
    await user.click(screen.getByRole('radio', { name: 'Colour' }))
    expect(screen.queryByRole('radio', { name: 'Brand' })).toBeNull()
    await user.type(screen.getByRole('textbox'), '#112233')
    expect(savedProps().colours).toEqual({ background: '#112233' })
  })
})
