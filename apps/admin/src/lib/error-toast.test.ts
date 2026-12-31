import { describe, expect, it } from 'vitest'
import { errorToastArgs } from './error-toast'

describe('errorToastArgs', () => {
  it('leaves a short error as its own title', () => {
    expect(errorToastArgs('Could not save the product.')).toEqual({
      message: 'Could not save the product.',
      data: undefined,
    })
  })

  it('splits a long error after its first sentence, keeping every word', () => {
    const text =
      'Shipway did not book the parcel. In Shipway, check the wallet balance and that the pickup warehouse is active.'
    const { message, data } = errorToastArgs(text)
    expect(message).toBe('Shipway did not book the parcel.')
    expect(data?.description).toBe(
      'In Shipway, check the wallet balance and that the pickup warehouse is active.',
    )
  })

  it('does not split at "Rs." or "e.g."', () => {
    const text =
      'The COD fee of Rs. 50 is more than the order allows for this pincode, e.g. 110001 or 400001 in this zone.'
    expect(errorToastArgs(text).message).toBe(text)
  })

  it('keeps the whole message when its first sentence is too long for a title', () => {
    const text = `${'word '.repeat(25).trim()}. Then a second sentence that explains it.`
    expect(errorToastArgs(text).message).toBe(text)
  })

  it('never touches an error that brings its own description', () => {
    const text = 'A long error that is long enough to be split if it had no description. Second.'
    const { message, data } = errorToastArgs(text, { description: 'Own words' })
    expect(message).toBe(text)
    expect(data?.description).toBe('Own words')
  })

  it('keeps an error with a button until it is closed', () => {
    const onClick = () => {}
    const { data } = errorToastArgs('Pickup refused.', {
      duration: 20_000,
      action: { label: 'Open', onClick },
    })
    expect(data?.duration).toBe(Infinity)
  })

  it('lets a short error without buttons close on its own', () => {
    expect(errorToastArgs('Nope.', { duration: 6000 }).data?.duration).toBe(6000)
  })
})
