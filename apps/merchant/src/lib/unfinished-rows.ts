import type { unfinishedCopy } from '@/data/unfinished'
import { fill } from './fill'
import { money } from './format'
import type { Tone } from './order-status'
import { agoWords, type Basket, basketChip, type Draft, draftChip, sourceWord } from './unfinished'

type Copy = typeof unfinishedCopy

/** What one row of the Unfinished list says. */
type Row = {
  id: string
  name: string
  amount: string
  sub: string
  chip: { tone: Tone; label: string }
  source: string | null
}

const items = (n: number, copy: Copy) => (n === 1 ? copy.itemOne : fill(copy.items, { n }))

export function basketRow(b: Basket, copy: Copy): Row {
  const chip = basketChip(b)
  const first = b.firstTitle
    ? `${b.firstTitle}${b.itemCount > 1 ? ` +${b.itemCount - 1}` : ''}`
    : items(b.itemCount, copy)
  return {
    id: b.id,
    name: b.customerName ?? b.email ?? b.phone ?? copy.noName,
    amount: money(b.subtotalPaise),
    sub: `${first} · ${agoWords(b.updatedAt, copy.ago)}`,
    chip: { tone: chip.tone, label: copy.status[chip.key] },
    source: sourceWord(b.touch, copy),
  }
}

export function draftRow(d: Draft, copy: Copy): Row {
  const chip = draftChip(d)
  return {
    id: d.id,
    name: d.customerName ?? d.email ?? copy.noName,
    amount: money(d.totalPaise),
    sub: `${items(d.lineCount, copy)} · ${agoWords(d.lastActivityAt ?? d.createdAt, copy.ago)}`,
    chip: { tone: chip.tone, label: copy.status[chip.key] },
    // Only a shopper came from somewhere; the shop's own drafts did not.
    source: d.source === 'checkout' ? sourceWord(d.touch, copy) : null,
  }
}
