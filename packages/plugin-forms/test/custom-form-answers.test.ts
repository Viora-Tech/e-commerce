import { describe, expect, it } from 'vitest'
import {
  AGREED,
  agreementText,
  answerError,
  answerLine,
  cleanFields,
  signatureError,
  signerNameKey,
  submitterOf,
} from '../src/custom-form-types'
import { checkSubmission, submissionsCsv, submissionText } from '../src/custom-forms'

/* Agreement and signature fields. Pure: no database, so these run without one. */

const FIELDS = cleanFields([
  { label: 'Company Name', type: 'text', required: true },
  {
    label: 'Authorization',
    type: 'agreement',
    required: true,
    placeholder: 'dropped',
    help: 'I confirm that {company_name} authorizes Viora India. {unknown} stays.',
  },
  { label: 'Signature', type: 'signature', required: true, placeholder: 'Full name' },
])
const [company, agree, sign] = FIELDS as [
  (typeof FIELDS)[number],
  (typeof FIELDS)[number],
  (typeof FIELDS)[number],
]

/** A line long enough to be a signature (more ink than a tap). */
const INK = JSON.stringify([
  [
    [10, 10],
    [200, 10],
  ],
])
const TAP = JSON.stringify([
  [
    [10, 10],
    [12, 11],
  ],
])
const NOW = new Date('2026-12-30T10:00:00.000Z')

describe('agreement and signature fields', () => {
  it('keeps the new types; an agreement drops its placeholder, a signature keeps it', () => {
    expect(FIELDS.map((f) => f.type)).toEqual(['text', 'agreement', 'signature'])
    expect(agree.placeholder).toBeUndefined()
    expect(sign.placeholder).toBe('Full name')
  })

  it('fills {field_key} from the typed answers; blank shows ____, unknown stays', () => {
    expect(agreementText(agree, FIELDS, { company_name: ' Acme Ltd ' })).toBe(
      'I confirm that Acme Ltd authorizes Viora India. {unknown} stays.',
    )
    expect(agreementText(agree, FIELDS, {})).toContain('that ____ authorizes')
    const plain = cleanFields([{ label: 'I agree to the terms', type: 'agreement' }])[0]
    expect(plain && agreementText(plain, [], {})).toBe('I agree to the terms')
  })

  it('a required agreement must be ticked', () => {
    expect(answerError(agree, '')).toBe('agree')
    expect(answerError(agree, 'no')).toBe('agree')
    expect(answerError(agree, AGREED)).toBeNull()
    expect(answerError({ ...agree, required: false }, '')).toBeNull()
  })

  it('a signature needs ink and a name; a tap, bad JSON or too many points is refused', () => {
    expect(signatureError(sign, INK, 'Li Wei')).toBeNull()
    expect(signatureError(sign, '', '')).toBe('signature')
    expect(signatureError({ ...sign, required: false }, '', '')).toBeNull()
    expect(signatureError({ ...sign, required: false }, '', 'Li Wei')).toBe('signature')
    expect(signatureError(sign, INK, 'L')).toBe('signatureName')
    expect(signatureError(sign, TAP, 'Li Wei')).toBe('signature')
    expect(signatureError(sign, '{"x":1}', 'Li Wei')).toBe('signature')
    expect(signatureError(sign, 'not json', 'Li Wei')).toBe('signature')
    expect(signatureError(sign, JSON.stringify([[[700, 10]]]), 'Li Wei')).toBe('signature')
    const many = JSON.stringify(
      Array.from({ length: 9 }, () => Array.from({ length: 500 }, (_, i) => [i % 600, 5])),
    )
    expect(signatureError(sign, many, 'Li Wei')).toBe('signature')
  })

  it('checkSubmission stores the filled words, the points, the name and the time', () => {
    const r = checkSubmission(
      FIELDS,
      {
        company_name: 'Acme Ltd',
        authorization: AGREED,
        signature: INK,
        [signerNameKey('signature')]: ' Li Wei ',
      },
      [],
      NOW,
    )
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.data.authorization).toEqual({
      agreed: true,
      text: 'I confirm that Acme Ltd authorizes Viora India. {unknown} stays.',
      at: NOW.toISOString(),
    })
    expect(r.data.signature).toEqual({
      name: 'Li Wei',
      strokes: [
        [
          [10, 10],
          [200, 10],
        ],
      ],
      at: NOW.toISOString(),
    })
    // The name-only key is never kept as an answer of its own.
    expect(Object.keys(r.data).sort()).toEqual(['authorization', 'company_name', 'signature'])
    expect(submitterOf(FIELDS, r.data).name).toBe('Acme Ltd')
  })

  it('refuses an unticked agreement and a missing signature with their own codes', () => {
    const r = checkSubmission(FIELDS, { company_name: 'Acme' }, [], NOW)
    expect(r).toEqual({ ok: false, errors: { authorization: 'agree', signature: 'signature' } })
  })

  it('CSV and email say "Agreed at" and "Signed by <name> at"', () => {
    const at = NOW.toISOString()
    const row = {
      id: 's1',
      storeId: 'st',
      formId: 'f',
      data: {
        company_name: 'Acme',
        authorization: { agreed: true as const, text: 'I confirm', at },
        signature: { name: 'Li Wei', strokes: [[[0, 0] as [number, number]]], at },
      },
      files: [],
      submitterName: '',
      submitterEmail: '',
      ip: '',
      createdAt: NOW,
    }
    expect(answerLine(row.data.authorization)).toBe(`Agreed at ${at}`)
    expect(submissionsCsv(FIELDS, [row])).toBe(
      `Company Name,Authorization,Signature,Submitted at\r\nAcme,Agreed at ${at},Signed by Li Wei at ${at},${at}`,
    )
    expect(submissionText(FIELDS, row)).toBe(
      `Company Name: Acme\nAuthorization: Agreed at ${at}\nSignature: Signed by Li Wei at ${at}`,
    )
  })
})
