// @vitest-environment jsdom
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { describe, expect, it } from 'vitest'
import { customizeContent } from '@/data/customize'
import LayersHeader from './layers-header'

const copy = customizeContent.panels

function Harness() {
  const [query, setQuery] = useState('')
  return (
    <>
      <LayersHeader title="Home page" query={query} onQueryChange={setQuery} />
      <output>{query}</output>
    </>
  )
}

describe('LayersHeader', () => {
  it('shows the template name, and the search icon swaps it for a search box', async () => {
    const user = userEvent.setup()
    render(<Harness />)
    expect(screen.getByRole('heading', { name: 'Home page' })).toBeTruthy()
    await user.click(screen.getByRole('button', { name: copy.searchLayers }))
    expect(screen.queryByRole('heading', { name: 'Home page' })).toBeNull()
    await user.type(screen.getByRole('searchbox', { name: copy.searchLayers }), 'hero')
    expect(screen.getByRole('status').textContent).toBe('hero')
  })

  it('Escape clears the search and brings the name back', async () => {
    const user = userEvent.setup()
    render(<Harness />)
    await user.click(screen.getByRole('button', { name: copy.searchLayers }))
    await user.type(screen.getByRole('searchbox', { name: copy.searchLayers }), 'hero{Escape}')
    expect(screen.getByRole('status').textContent).toBe('')
    expect(screen.getByRole('heading', { name: 'Home page' })).toBeTruthy()
  })

  it('the cross closes the search', async () => {
    const user = userEvent.setup()
    render(<Harness />)
    await user.click(screen.getByRole('button', { name: copy.searchLayers }))
    await user.type(screen.getByRole('searchbox', { name: copy.searchLayers }), 'x')
    await user.click(screen.getByRole('button', { name: copy.closeSearch }))
    expect(screen.getByRole('status').textContent).toBe('')
    expect(screen.queryByRole('searchbox')).toBeNull()
  })
})
