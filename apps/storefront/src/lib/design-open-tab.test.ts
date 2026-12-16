// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { isOpeningTab, openTabsAround } from './design-open-tab'

const clicked = vi.fn()

beforeEach(() => {
  clicked.mockClear()
  document.body.innerHTML = `
    <div data-block-id="tabs">
      <div role="tablist"><button role="tab" aria-selected="true">A</button><button role="tab" aria-selected="false">B</button></div>
      <div><div role="tabpanel" id="a"></div><div role="tabpanel" id="b"><p id="text">x</p></div></div>
    </div>`
  for (const tab of document.querySelectorAll('[role="tab"]'))
    tab.addEventListener('click', () => clicked(tab.textContent, isOpeningTab()))
})

describe('openTabsAround', () => {
  it('opens the closed tab a picked block is in, marked as our own click', () => {
    openTabsAround(document.getElementById('text'))
    expect(clicked.mock.calls).toEqual([['B', true]])
    expect(isOpeningTab()).toBe(false)
  })

  it('leaves an open tab and blocks outside tabs alone', () => {
    openTabsAround(document.getElementById('a'))
    openTabsAround(document.body)
    openTabsAround(null)
    expect(clicked).not.toHaveBeenCalled()
  })
})
