/** SOURCE OF TRUTH: inbox template values tests — Inbox template values: placeholders, suggestions from the customer and order, the filled text. */
import { describe, expect, it } from 'vitest'
import {
  EMPTY_TEMPLATE_FACTS,
  fillTemplateBody,
  suggestTemplateVariables,
  templatePlaceholders,
  templateVariableCount,
  templateVariablesComplete,
} from './whatsapp-template-fill'

const facts = {
  firstName: 'Asha',
  fullName: 'Asha Rao',
  orderNumber: '#1042',
  storeName: 'Waimers',
}

describe('WhatsApp template values in Inbox', () => {
  it('reads placeholders in number order, once each', () => {
    expect(templatePlaceholders('{{2}} and {{1}} and {{2}}')).toEqual([1, 2])
    expect(templateVariableCount('No values here')).toBe(0)
    expect(templateVariableCount('Hi {{1}}, {{3}}')).toBe(3)
  })

  it('suggests the name, the order number and the store name from the words before each', () => {
    expect(
      suggestTemplateVariables('Hi {{1}}, your order {{2}} from {{3}} is ready.', facts),
    ).toEqual(['Asha', '#1042', 'Waimers'])
    expect(suggestTemplateVariables('Order #{{1}} update for {{2}}', facts)).toEqual(['1042', ''])
  })

  it('an unknown first value gets the first name; unknown facts stay empty', () => {
    expect(suggestTemplateVariables('{{1}}, we have news about {{2}}', facts)).toEqual(['Asha', ''])
    expect(suggestTemplateVariables('Hi {{1}}, order {{2}}', EMPTY_TEMPLATE_FACTS)).toEqual([
      '',
      '',
    ])
  })

  it('needs every value before it can send, and fills the preview', () => {
    expect(templateVariablesComplete('Hi {{1}}, order {{2}}', ['Asha', ' '])).toBe(false)
    expect(templateVariablesComplete('Hi {{1}}, order {{2}}', ['Asha', '#1'])).toBe(true)
    expect(templateVariablesComplete('No values', [])).toBe(true)
    expect(fillTemplateBody('Hi {{1}}, order {{2}}', ['Asha', ''])).toBe('Hi Asha, order {{2}}')
  })
})
