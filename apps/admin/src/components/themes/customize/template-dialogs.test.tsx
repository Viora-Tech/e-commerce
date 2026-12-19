// @vitest-environment jsdom
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { customizeContent } from '@/data/customize'
import CreateTemplateDialog from './create-template-dialog'
import TemplateManagerDialogs from './template-manager-dialogs'

const create = customizeContent.createDialog
const templates = customizeContent.templates

function manager(action: 'rename' | 'delete', used = 3) {
  return {
    pending: { action, kind: 'product' as const, suffix: 'preorder' },
    usedBy: () => used,
    busy: false,
    setPending: vi.fn(),
    rename: vi.fn(),
    remove: vi.fn(),
    duplicate: vi.fn(),
    refresh: vi.fn(),
  }
}

describe('CreateTemplateDialog (frame 38)', () => {
  it('names the kind, shows what it saves as and copies the chosen template', async () => {
    const onCreate = vi.fn()
    const user = userEvent.setup()
    render(
      <CreateTemplateDialog
        current={{ key: 'product', suffix: '' }}
        initialKind="product"
        alternates={[{ template: 'product', suffix: 'sale' }]}
        busy={false}
        onCancel={vi.fn()}
        onCreate={onCreate}
      />,
    )
    expect(screen.getByRole('heading', { name: create.titleFor.product })).toBeTruthy()
    expect(screen.queryByRole('combobox', { name: create.kind })).toBeNull()
    await user.type(screen.getByLabelText(create.name), 'Preorder')
    expect(screen.getByText(create.nameHelp('product.preorder'))).toBeTruthy()
    expect(screen.getByText(create.assignHelp.product)).toBeTruthy()
    await user.click(screen.getByRole('button', { name: create.confirm }))
    expect(onCreate).toHaveBeenCalledWith('product', 'preorder', '')
  })

  it('saves a name with spaces as its hyphenated address and says when it is taken', async () => {
    const onCreate = vi.fn()
    const user = userEvent.setup()
    render(
      <CreateTemplateDialog
        current={{ key: 'page', suffix: '' }}
        initialKind="page"
        alternates={[{ template: 'page', suffix: 'sale' }]}
        busy={false}
        onCancel={vi.fn()}
        onCreate={onCreate}
      />,
    )
    const input = screen.getByLabelText(create.name)
    await user.type(input, 'QA Empty')
    expect(screen.getByText(create.nameHelp('page.qa-empty'))).toBeTruthy()
    await user.click(screen.getByRole('button', { name: create.confirm }))
    expect(onCreate).toHaveBeenCalledWith('page', 'qa-empty', '')
    await user.clear(input)
    await user.type(input, 'Sale')
    expect(screen.getByText(create.nameTaken)).toBeTruthy()
    await user.clear(input)
    await user.type(input, '!!')
    expect(screen.getByText(create.nameNeedsLetters)).toBeTruthy()
  })
})

describe('TemplateManagerDialogs (frame 39)', () => {
  it('rename says who moves with the new name', () => {
    render(<TemplateManagerDialogs manager={manager('rename') as never} />)
    expect(
      screen.getByText(templates.renameDialog.moves(templates.usedBy(3, 'product'))),
    ).toBeTruthy()
  })

  it('delete names product.preorder and who falls back', () => {
    render(<TemplateManagerDialogs manager={manager('delete') as never} />)
    expect(screen.getByText(templates.deleteDialog.title('product.preorder'))).toBeTruthy()
    expect(
      screen.getByText(templates.deleteDialog.fallback(templates.usedBy(3, 'product'), 'product')),
    ).toBeTruthy()
    expect(screen.getByRole('button', { name: templates.deleteDialog.confirm })).toBeTruthy()
  })
})
