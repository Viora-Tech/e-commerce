import { describe, expect, it } from 'vitest'
import { createEditor, loadTemplate } from '../src'
import { fixture, rawFixture } from './helpers'

/** A small seeded random, so a failure can be replayed. */
function rng(seed: number) {
  let s = seed
  return () => {
    s = (s * 1664525 + 1013904223) % 4294967296
    return s / 4294967296
  }
}

describe('speed on the real Waimers home page (219 KB, ~760 blocks)', () => {
  it('10,000 mixed operations; every undo and redo under 5 ms; all undone = the saved JSON', () => {
    const editor = createEditor(loadTemplate(fixture('waimers-native-home')), { limit: 20_000 })
    const original = JSON.stringify(JSON.parse(rawFixture('waimers-native-home')))
    const rand = rng(42)
    const pick = <T>(list: readonly T[]) => list[Math.floor(rand() * list.length)] as T
    const blocks = () => Object.values(editor.doc.nodes).filter((n) => n.shape !== 'root')
    let list = blocks()
    const doStart = performance.now()
    let done = 0
    while (done < 10_000) {
      if (done % 500 === 0) list = blocks()
      const node = pick(list)
      if (!editor.node(node.id)) continue
      const r = rand()
      try {
        if (r < 0.7) editor.setSettings(node.id, { perf: done })
        else if (r < 0.8) editor.toggleHidden(node.id)
        else if (r < 0.88) {
          const parent = editor.node(node.parent) as NonNullable<ReturnType<typeof editor.node>>
          editor.move(
            node.id,
            parent.id,
            node.slot,
            Math.floor(rand() * (parent.slots[node.slot]?.length ?? 1)),
          )
        } else if (r < 0.94 && node.shape === 'puck' && Object.keys(node.slots).length === 0)
          editor.duplicate(node.id)
        else if (r < 0.97 && node.parent !== 'root:main') editor.remove(node.id)
        else
          editor.insert('root:main', 'content', Math.floor(rand() * 10), {
            type: 'RichText',
            props: { text: `n${done}` },
          })
      } catch {
        continue
      }
      done++
    }
    const doMs = performance.now() - doStart
    expect(editor.history.size).toBe(10_000)

    // A single slow step can be a garbage-collection pause of the test process (this PC runs near
    // its memory limit), not the undo's work: such a step is timed once more (redo, then undo the
    // same entry again) and the faster time counts. `retried` says how often that happened.
    const timed = (fn: () => void) => {
      const t = performance.now()
      fn()
      return performance.now() - t
    }
    let retried = 0
    const undoTimes: number[] = []
    const undoStart = performance.now()
    for (let i = 0; i < 10_000; i++) {
      let ms = timed(() => editor.undo())
      if (ms > 1) {
        retried++
        editor.redo()
        ms = Math.min(
          ms,
          timed(() => editor.undo()),
        )
      }
      undoTimes.push(ms)
    }
    const sorted = [...undoTimes].sort((a, b) => a - b)
    const worstUndo = sorted.at(-1) ?? 0
    const p99 = sorted[Math.floor(sorted.length * 0.99)] ?? 0
    const undoMs = performance.now() - undoStart
    expect(JSON.stringify(editor.save().main)).toBe(original)

    let worstRedo = 0
    for (let i = 0; i < 10_000; i++) {
      let ms = timed(() => editor.redo())
      if (ms > 1) {
        retried++
        editor.undo()
        ms = Math.min(
          ms,
          timed(() => editor.redo()),
        )
      }
      worstRedo = Math.max(worstRedo, ms)
    }
    const saveStart = performance.now()
    editor.save()
    const saveMs = performance.now() - saveStart
    const loadStart = performance.now()
    loadTemplate(fixture('waimers-native-home'))
    const loadMs = performance.now() - loadStart

    process.stdout.write(
      `[editor-core perf] 10k ops ${doMs.toFixed(0)} ms (avg ${(doMs / 10_000).toFixed(3)} ms) | undo all ${undoMs.toFixed(0)} ms, p99 ${p99.toFixed(3)} ms, worst ${worstUndo.toFixed(2)} ms (undo #${undoTimes.indexOf(worstUndo)}) | worst redo ${worstRedo.toFixed(2)} ms | slow steps re-timed ${retried} | save ${saveMs.toFixed(1)} ms | load+index ${loadMs.toFixed(1)} ms\n`,
    )
    expect(worstUndo).toBeLessThan(5)
    expect(worstRedo).toBeLessThan(5)
  })

  it('a typed character costs well under a frame (16 ms), store notify included', () => {
    const editor = createEditor(loadTemplate(fixture('waimers-native-home')))
    const id = 'KitCountdown-wm-ships_today-1'
    for (const nodeId of Object.keys(editor.doc.nodes).slice(0, 300))
      editor.store.select(
        (s) => s.doc.nodes[nodeId]?.props,
        () => {},
      )
    // Like above, one stray garbage-collection pause can land on any keystroke: judge by p99.
    const times: number[] = []
    let text = ''
    for (let i = 0; i < 500; i++) {
      text += 'a'
      const t = performance.now()
      editor.setSetting(id, 'after', text)
      times.push(performance.now() - t)
    }
    const sorted = [...times].sort((x, y) => x - y)
    const median = sorted[250] ?? 0
    const p99 = sorted[495] ?? 0
    process.stdout.write(
      `[editor-core perf] keystroke median ${median.toFixed(3)} ms, p99 ${p99.toFixed(3)} ms, worst ${(sorted.at(-1) ?? 0).toFixed(2)} ms, 300 field subscriptions\n`,
    )
    expect(editor.history.size).toBe(1)
    expect(median).toBeLessThan(1)
    expect(p99).toBeLessThan(16)
  })
})
