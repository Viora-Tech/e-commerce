import { readFileSync } from 'node:fs'
import type { TemplateData } from '../src'

/** Waimers templates from the local DB (24 Dec), WhatsApp number replaced. */
export const FIXTURES = [
  'waimers-native-home',
  'waimers-native-header',
  'waimers-native-footer',
  'waimers-native-product',
  'waimers-glide-home',
  'waimers-glide-header',
] as const

export const rawFixture = (name: string): string =>
  readFileSync(new URL(`./fixtures/${name}.json`, import.meta.url), 'utf8')

export const fixture = (name: string): TemplateData => JSON.parse(rawFixture(name)) as TemplateData
