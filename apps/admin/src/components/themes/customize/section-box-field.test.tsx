// @vitest-environment jsdom
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import SectionBoxField from './section-box-field'

const props = { id: 'bar', paddingTop: 10, paddingBottom: 12, colours: { background: '' } }
const section = { type: 'BlocksAnnouncementBar', props }
const dispatch = vi.fn()
const puck = {
  selectedItem: section,
  config: {
    components: {
      BlocksAnnouncementBar: { fields: { paddingTop: { max: 240 } }, defaultProps: {} },
    },
  },
  appState: { data: { root: {}, content: [section] } },
  dispatch,
}
vi.mock('@/components/media/media-pick-dialog', () => ({ default: () => null }))
vi.mock('@/lib/customize-puck', async (original) => ({
  ...(await original<typeof import('@/lib/customize-puck')>()),
  useCustomizePuck: (select: (s: typeof puck) => unknown) => select(puck),
}))

beforeEach(() => dispatch.mockReset())

const savedProps = () => dispatch.mock.calls.at(-1)?.[0].data.props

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
