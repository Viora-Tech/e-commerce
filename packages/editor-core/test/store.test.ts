import { describe, expect, it } from 'vitest'
import { createEditor, createStore, loadTemplate, shallowEqual } from '../src'
import { fixture } from './helpers'

describe('createStore', () => {
  it('calls a slice listener only when its slice changes', () => {
    const store = createStore({ a: 1, b: 1 })
    const seen: [number, number][] = []
    store.select(
      (s) => s.a,
      (v, prev) => seen.push([v, prev]),
    )
    store.set((s) => ({ ...s, b: 2 }))
    store.set((s) => ({ ...s, a: 5 }))
    expect(seen).toEqual([[5, 1]])
  })

  it('batches several sets into one notification, and unsubscribes', () => {
    const store = createStore({ n: 0 })
    let calls = 0
    const off = store.subscribe(() => calls++)
    store.batch(() => {
      store.set({ n: 1 })
      store.set({ n: 2 })
    })
    expect(calls).toBe(1)
    off()
    store.set({ n: 3 })
    expect(calls).toBe(1)
  })

  it('shallowEqual compares arrays and objects by item', () => {
    expect(shallowEqual([1, 'a'], [1, 'a'])).toBe(true)
    expect(shallowEqual({ a: 1 }, { a: 1, b: 2 })).toBe(false)
    expect(shallowEqual([{}], [{}])).toBe(false)
  })
})

describe('field subscriptions on the editor', () => {
  it('typing in one field wakes only that field', () => {
    const editor = createEditor(loadTemplate(fixture('waimers-native-home')))
    const ids = Object.keys(editor.doc.nodes)
      .filter((id) => editor.doc.nodes[id]?.shape === 'puck')
      .slice(0, 200)
    const woke: string[] = []
    for (const id of ids)
      editor.store.select(
        (s) => s.doc.nodes[id]?.props._name,
        () => woke.push(id),
      )
    const target = ids[3] as string
    editor.setSetting(target, '_name', 'Renamed')
    expect(woke).toEqual([target])
  })
})
