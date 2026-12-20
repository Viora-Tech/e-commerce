/** SOURCE OF TRUTH: contract text tests — WHAT: blanks, headings, examples and the signature's path / WHY: the page, the admin and the PDF all print what these return */
import { describe, expect, it } from 'vitest'
import {
  CONTRACT_TEMPLATES,
  contractBlocks,
  fillContractText,
  isExampleText,
  SignatureSchema,
  signaturePath,
} from './client'

const fill = {
  company: 'A & B <Traders>',
  store: 'Shop',
  paymentTerms: 'net_15',
  startsOn: '2027-01-01',
}

describe('contract text', () => {
  it('fills the blanks once, leaves unknown ones, and never reads a name as a blank', () => {
    expect(fillContractText('{company} {payment} {start} {other}', fill)).toBe(
      'A & B <Traders> within 15 days of its date 1 Jan 2027 {other}',
    )
    expect(fillContractText('{company}', { ...fill, company: '{store}' })).toBe('{store}')
    expect(fillContractText('{constructor}', fill)).toBe('{constructor}')
    expect(fillContractText('Ends on {end}.', fill)).toBe(
      'Ends on a date both sides agree in writing.',
    )
  })

  it('splits headings from text', () => {
    expect(
      contractBlocks('1. Supply\r\nOne line\nand another\n\nNew part\n2. This is a sentence.'),
    ).toEqual([
      { key: 'heading-0', kind: 'heading', text: '1. Supply' },
      { key: 'text-1', kind: 'text', text: 'One line\nand another' },
      { key: 'text-2', kind: 'text', text: 'New part\n2. This is a sentence.' },
    ])
  })

  it('knows an untouched example', () => {
    const [supply] = CONTRACT_TEMPLATES
    expect(isExampleText(`${supply.body}\n`)).toBe(true)
    expect(isExampleText(`${supply.body} Ours.`)).toBe(false)
    expect(isExampleText('')).toBe(false)
  })

  it('writes a signature from numbers only', () => {
    const strokes = SignatureSchema.parse([
      [
        [0, 0],
        [100, 50],
      ],
      [[3, 4]],
    ])
    expect(signaturePath(strokes)).toBe('M0 0L100 50M3 4h0.1')
  })
})
