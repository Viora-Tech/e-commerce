/** SOURCE OF TRUTH: Blocks theme tests. WHAT the starter footer tree, the block tree helpers (nesting, move, ids) and the token to CSS variable mapping. No database. */
import { describe, expect, it } from 'vitest'
import {
  findInTree,
  insertInTree,
  MAX_BLOCK_DEPTH,
  moveInTree,
  removeFromTree,
  treeDepth,
  treeHeight,
  treeIds,
  walkTree,
  withUniqueIds,
} from './block-tree'
import {
  BLOCKS_DEFAULTS,
  BLOCKS_THEME_TYPES,
  blocksFooterSection,
  blocksThemeTemplate,
} from './blocks-theme-defaults'
import { blocksTokenVars, DEFAULT_BLOCKS_TOKENS, readableOn } from './blocks-tokens'
import { blocksShellCss, themeToCss } from './css'
import type { StoredBlock } from './nested-blocks'
import { defaultTheme, parseTheme } from './schema'
import { themeToCssVars } from './vars'

const names = (root = blocksFooterSection()) => {
  const out: string[] = []
  walkTree(root, (node, _place, depth) =>
    out.push(`${'  '.repeat(depth)}${String(node.props._name ?? node.type)}`),
  )
  return out
}

describe('the Blocks footer', () => {
  it('is the Figma tree of groups and blocks', () => {
    expect(names()).toEqual([
      'BlocksFooter',
      '  Top',
      '    Brand',
      '      BlocksLogo',
      '      BlocksText',
      '      BlocksSocialIcons',
      '    Shop',
      '    Help',
      '    About',
      '    Newsletter',
      '      BlocksHeading',
      '      BlocksEmailSignup',
      '  BlocksDivider',
      '  Bottom',
      '    BlocksCopyright',
      '    BlocksPaymentIcons',
    ])
  })

  it('gives every node its type defaults and a unique id', () => {
    const root = blocksFooterSection()
    const ids = treeIds(root)
    expect(new Set(ids).size).toBe(ids.length)
    walkTree(root, (node) => {
      for (const key of Object.keys(BLOCKS_DEFAULTS[node.type as keyof typeof BLOCKS_DEFAULTS]))
        expect(node.props).toHaveProperty(key)
    })
    // Each call is a fresh copy: editing one never edits the next theme's footer.
    const a = blocksFooterSection()
    ;(a.props.content as unknown[]).length = 0
    expect((blocksFooterSection().props.content as unknown[]).length).toBe(3)
  })

  it('stores the Footer and its Bottom bar; header and home start empty', () => {
    const group = blocksThemeTemplate('footer').content as unknown as StoredBlock[]
    expect(group.map((s) => names(s).filter((n) => !n.startsWith('    ')))).toEqual([
      ['BlocksFooter', '  Brand and about', '  Shop', '  Help', '  About', '  Email signup'],
      [
        'Bottom bar',
        '  BlocksDivider',
        '  BlocksCopyright',
        '  BlocksPaymentIcons',
        '  Policy links',
      ],
    ])
    const ids = group.flatMap((s) => treeIds(s))
    expect(new Set(ids).size).toBe(ids.length)
    expect(blocksThemeTemplate('header').content).toEqual([])
    expect(blocksThemeTemplate('home').content).toEqual([])
  })
})

describe('block tree', () => {
  it('moves a block into another group, at any depth', () => {
    const root = blocksFooterSection()
    const moved = moveInTree(root, 'blocks-footer-copyright', 'blocks-footer-brand', 'content', 1)
    const brand = findInTree(moved, 'blocks-footer-brand')?.node
    expect(
      ((brand?.props.content ?? []) as { props: { id: string } }[]).map((c) => c.props.id),
    ).toEqual([
      'blocks-footer-logo',
      'blocks-footer-copyright',
      'blocks-footer-tagline',
      'blocks-footer-social',
    ])
    expect(findInTree(moved, 'blocks-footer-copyright')?.place).toEqual({
      parentId: 'blocks-footer-brand',
      slot: 'content',
      index: 1,
    })
    // The original is untouched.
    expect(findInTree(root, 'blocks-footer-copyright')?.place?.parentId).toBe(
      'blocks-footer-bottom',
    )
  })

  it('refuses to move a group into itself or its own children', () => {
    const root = blocksFooterSection()
    expect(moveInTree(root, 'blocks-footer-top', 'blocks-footer-brand', 'content', 0)).toBe(root)
    expect(moveInTree(root, 'blocks-footer-top', 'blocks-footer-top', 'content', 0)).toBe(root)
    expect(moveInTree(root, 'blocks-footer', 'blocks-footer-top', 'content', 0)).toBe(root)
  })

  it('adds a new group inside a group and removes blocks', () => {
    const root = blocksFooterSection()
    const group = { type: BLOCKS_THEME_TYPES.group, props: { id: 'g-new', content: [] } }
    const added = insertInTree(root, group, 'blocks-footer-newsletter', 'content', 99)
    expect(findInTree(added, 'g-new')?.place).toEqual({
      parentId: 'blocks-footer-newsletter',
      slot: 'content',
      index: 2,
    })
    const removed = removeFromTree(added, 'blocks-footer-top')
    expect(treeIds(removed)).not.toContain('blocks-footer-logo')
    expect(treeIds(removed)).toContain('blocks-footer-bottom')
  })

  it('keeps unique ids and replaces missing or repeated ones', () => {
    const root = blocksFooterSection()
    const copy = findInTree(root, 'blocks-footer-brand')?.node
    if (!copy) throw new Error('no brand')
    const pasted = insertInTree(root, copy, 'blocks-footer-bottom', 'content', 0)
    const noId = insertInTree(
      pasted,
      { type: BLOCKS_THEME_TYPES.divider, props: {} as { id: string } },
      'blocks-footer-bottom',
      'content',
      0,
    )
    let n = 0
    const fixed = withUniqueIds(noId, (type) => `${type}-${++n}`)
    const ids = treeIds(fixed)
    expect(new Set(ids).size).toBe(ids.length)
    // The first copy of every id stays (saved selection, canvas clicks); the paste is renamed.
    expect(findInTree(fixed, 'blocks-footer-brand')?.place?.parentId).toBe('blocks-footer-top')
    expect(ids).toContain('BlocksDivider-1')
    expect(ids.filter((id) => id.startsWith('BlocksGroup-'))).toHaveLength(1)
    expect(withUniqueIds(root, () => 'never')).toEqual(root)
  })

  it('refuses to nest blocks deeper than the limit (insert, paste, move)', () => {
    const group = (id: string, content: unknown[] = []) => ({
      type: BLOCKS_THEME_TYPES.group,
      props: { id, content },
    })
    // Footer > g1 > g2 > … > g8: g8 sits at the last level a block may take.
    let root = blocksFooterSection()
    let parent = 'blocks-footer'
    for (let level = 1; level <= MAX_BLOCK_DEPTH; level++) {
      root = insertInTree(root, group(`g${level}`), parent, 'content', 0)
      parent = `g${level}`
    }
    expect(treeDepth(root, `g${MAX_BLOCK_DEPTH}`)).toBe(MAX_BLOCK_DEPTH)
    // Nothing goes inside the deepest group.
    expect(insertInTree(root, group('too-deep'), parent, 'content', 0)).toBe(root)
    // A pasted group with a child fits one level higher only.
    const pair = group('pair', [group('pair-child')])
    expect(treeHeight(pair)).toBe(1)
    expect(insertInTree(root, pair, `g${MAX_BLOCK_DEPTH - 1}`, 'content', 0)).toBe(root)
    expect(insertInTree(root, pair, `g${MAX_BLOCK_DEPTH - 2}`, 'content', 0)).not.toBe(root)
    // Moving the Brand group (one level of children) under g7 would put its blocks at level 9.
    expect(moveInTree(root, 'blocks-footer-brand', `g${MAX_BLOCK_DEPTH - 1}`, 'content', 0)).toBe(
      root,
    )
    expect(
      moveInTree(root, 'blocks-footer-brand', `g${MAX_BLOCK_DEPTH - 2}`, 'content', 0),
    ).not.toBe(root)
  })
})

describe('Blocks tokens', () => {
  it('become shadcn-style variables', () => {
    const vars = blocksTokenVars({ ...DEFAULT_BLOCKS_TOKENS, radius: 12, borderWidth: 2 })
    expect(vars['--background']).toBe('#2B2A30')
    expect(vars['--foreground']).toBe('#FFFFFF')
    expect(vars['--primary']).toBe('#FFFFFF')
    expect(vars['--primary-foreground']).toBe('#111111')
    expect(vars['--border']).toBe('#3E3D44')
    expect(vars['--radius']).toBe('0.75rem')
    expect(vars['--border-width']).toBe('0.125rem')
    expect(vars['--font-heading']).toContain('Inter')
    expect(vars['--font-body']).toContain('Figtree')
  })

  it('picks readable text on light and dark colours', () => {
    expect(readableOn('#FFFFFF')).toBe('#111111')
    expect(readableOn('#F5F0E6')).toBe('#111111')
    expect(readableOn('#101013')).toBe('#FFFFFF')
    expect(readableOn('#6C3BAA')).toBe('#FFFFFF')
  })

  it('reach the storefront root only for a Blocks theme', () => {
    expect(themeToCssVars(defaultTheme, 'light')['--background']).toBeUndefined()
    expect(themeToCss(defaultTheme)).not.toContain('--background:')
    const blocks = parseTheme({
      ...defaultTheme,
      blocks: { ...DEFAULT_BLOCKS_TOKENS, base: '#FFFFFF' },
    })
    expect(blocks.blocks?.base).toBe('#FFFFFF')
    expect(themeToCss(blocks)).toContain('--background:#FFFFFF')
    expect(themeToCssVars(blocks, 'dark')['--foreground']).toBe('#111111')
  })

  it('reads an older theme without the group as not a Blocks theme', () => {
    const { blocks: _drop, ...old } = defaultTheme
    expect(parseTheme(old).blocks).toBeNull()
  })
})

describe('blocksShellCss', () => {
  it('gives an imported theme on Blocks sections its missing tokens, and any other theme none', () => {
    expect(blocksShellCss(defaultTheme)).toBeNull()
    const theme = parseTheme({
      ...defaultTheme,
      blocks: { ...DEFAULT_BLOCKS_TOKENS, useSchemes: true },
    })
    const css = blocksShellCss(theme) ?? ''
    expect(css).toContain('--foreground:var(--color-ink)')
    expect(css).toContain('--radius:')
    expect(css).toContain('[data-slot=product-card] h3')
    // The theme's own fonts stay its own.
    expect(css).not.toContain('--font-')
  })
})
