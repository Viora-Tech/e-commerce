import { describe, expect, it } from 'vitest'
import { imageFileName } from './customize-image-file'

describe('imageFileName', () => {
  it('drops the folder, the query and the id our uploads add', () => {
    expect(
      imageFileName('https://x/stores/a/media/01a1fd68-3be1-75eb-86c5-ef9e749eef75-hero%20one.jpg'),
    ).toBe('hero one.jpg')
    expect(imageFileName('https://cdn.shopify.com/files/SHION-FRONT.jpg?v=17')).toBe(
      'SHION-FRONT.jpg',
    )
  })
})
