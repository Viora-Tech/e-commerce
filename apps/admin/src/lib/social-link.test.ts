import { describe, expect, it } from 'vitest'
import { socialText, socialUrl } from './social-link'

describe('socialUrl', () => {
  it('builds the profile link from an @name', () => {
    expect(socialUrl('instagram', '@waimers.in')).toBe('https://www.instagram.com/waimers.in')
    expect(socialUrl('youtube', '@waimers')).toBe('https://www.youtube.com/@waimers')
    expect(socialUrl('twitter', 'waimers')).toBe('https://x.com/waimers')
  })

  it('keeps a full link, and completes one without https://', () => {
    expect(socialUrl('facebook', 'https://fb.com/waimers')).toBe('https://fb.com/waimers')
    expect(socialUrl('youtube', 'youtube.com/@waimers')).toBe('https://youtube.com/@waimers')
    expect(socialUrl('discord', 'discord.gg/abc')).toBe('https://discord.gg/abc')
  })

  it('turns a phone number into a WhatsApp chat', () => {
    expect(socialUrl('whatsapp', '98765 43210')).toBe('https://wa.me/919876543210')
    expect(socialUrl('whatsapp', '+91 98765-43210')).toBe('https://wa.me/919876543210')
    expect(socialUrl('whatsapp', '+44 7911 123456')).toBe('https://wa.me/447911123456')
  })

  it('refuses what is half typed or not a link', () => {
    expect(socialUrl('instagram', 'https://')).toBeNull()
    expect(socialUrl('instagram', 'our page')).toBeNull()
    expect(socialUrl('whatsapp', '@waimers')).toBeNull()
    expect(socialUrl('whatsapp', '987')).toBeNull()
  })
})

describe('socialText', () => {
  it('shows a built link the way it was typed', () => {
    expect(socialText('instagram', 'https://www.instagram.com/waimers.in')).toBe('@waimers.in')
    expect(socialText('whatsapp', 'https://wa.me/919876543210')).toBe('+91 98765 43210')
  })

  it('leaves any other link whole', () => {
    expect(socialText('instagram', 'https://instagram.com/waimers')).toBe(
      'https://instagram.com/waimers',
    )
    expect(socialText('youtube', 'https://www.youtube.com/@waimers?sub=1')).toBe(
      'https://www.youtube.com/@waimers?sub=1',
    )
    expect(socialText('whatsapp', 'https://wa.me/message/ABC')).toBe('https://wa.me/message/ABC')
  })
})
