// @vitest-environment jsdom
import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { customizeContent } from '@/data/customize'
import { MAIN_ZONE } from '@/lib/customize-doc'
import { InsertContext } from '@/lib/customize-insert-context'
import { PanelOpenerContext } from '@/lib/customize-panel'
import EmptyTemplate from './empty-template'

const copy = customizeContent.tree

describe('EmptyTemplate (frame 36)', () => {
  it('says the page is empty, adds at the top and opens the AI panel', () => {
    const insert = vi.fn()
    const open = vi.fn()
    render(
      <PanelOpenerContext.Provider value={open}>
        <InsertContext.Provider value={insert}>
          <EmptyTemplate />
        </InsertContext.Provider>
      </PanelOpenerContext.Provider>,
    )
    expect(screen.getByText(copy.emptyPage)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: copy.add }))
    expect(insert).toHaveBeenCalledWith(expect.objectContaining({ zone: MAIN_ZONE, index: 0 }))
    fireEvent.click(screen.getByRole('button', { name: copy.buildWithAi }))
    expect(open).toHaveBeenCalledWith('ai')
  })
})
