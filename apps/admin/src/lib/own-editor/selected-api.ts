/**
 * SOURCE OF TRUTH: the own editor's `SelectedBlockApi` (`lib/selected-block.ts`), so the shared
 * block panels and inspector layout work on `@commerce/editor-core`. WHAT ids: panels speak saved
 * ids (`props.id`), the editor node ids; `nodeOfSaved` maps one to the other. Each edit is one
 * editor step (one undo). Plain logic, no React.
 */
import type { TemplateSection } from '@commerce/core/theme'
import {
  type Editor,
  insertStored,
  type NodeId,
  remove,
  type StoredBlock,
  storedOf,
} from '@commerce/editor-core'
import { withNewIds } from '../customize-block-panels'
import type { ComponentInfo, SelectedBlockApi } from '../selected-block'
import { movedInList } from './layers'
import { asCustomizeDoc } from './load'

/** The editor's saved page in the shape `asCustomizeDoc` reads (the same JSON, core's types). */
const savedDoc = (editor: Editor) =>
  editor.save() as unknown as Parameters<typeof asCustomizeDoc>[0]

/** The node with a saved id (Puck block ids are unique on a page). */
export function nodeOfSaved(editor: Editor, sid: string): NodeId | null {
  for (const node of Object.values(editor.doc.nodes)) if (node.sid === sid) return node.id
  return null
}

/** Settings only: a key that holds blocks changes through insert, move or remove. */
function settingsOnly(editor: Editor, id: NodeId, values: Record<string, unknown>) {
  const slots = editor.node(id)?.slots ?? {}
  return Object.fromEntries(Object.entries(values).filter(([k]) => k !== 'id' && !(k in slots)))
}

const lastStored = new WeakMap<
  Editor,
  { rev: number; id: NodeId | null; value: TemplateSection | null }
>()

/**
 * `id`'s block as saved (nested blocks included), or null for a root or a Liquid block. The same
 * object until the document changes (`rev`), so React can subscribe to it.
 */
export function selectedStored(editor: Editor, id: NodeId | null): TemplateSection | null {
  const rev = editor.store.get().rev
  const last = lastStored.get(editor)
  if (last && last.rev === rev && last.id === id) return last.value
  const node = id ? editor.node(id) : undefined
  const value =
    id && node?.shape === 'puck' ? (storedOf(editor.doc, id) as unknown as TemplateSection) : null
  lastStored.set(editor, { rev, id, value })
  return value
}

export function ownSelectedBlockApi(
  editor: Editor,
  components: Record<string, ComponentInfo | undefined>,
  selectedId: NodeId | null,
  selected: TemplateSection | null,
): SelectedBlockApi {
  const edit = (id: NodeId | null, values: Record<string, unknown>) => {
    if (id) editor.setSettings(id, settingsOnly(editor, id, values))
  }
  return {
    selected,
    props: (selected?.props ?? {}) as Record<string, unknown>,
    get data() {
      return asCustomizeDoc(savedDoc(editor))
    },
    components,
    patch: (values) => edit(selectedId, values),
    replaceSelected(block) {
      const node = selectedId ? editor.node(selectedId) : undefined
      if (!node) return
      const next = editor.run(
        (tx) => {
          const index = tx.get(node.parent).slots[node.slot]?.indexOf(node.id) ?? -1
          remove(tx, node.id)
          return insertStored(tx, node.parent, node.slot, index, block as unknown as StoredBlock)
        },
        { label: 'replace' },
      )
      editor.select(next)
    },
    patchBlock: (sid, values) => edit(nodeOfSaved(editor, sid), values),
    // The canvas draws a block again after every change: nothing to load here.
    reload: () => undefined,
    openBlock(sid) {
      const id = nodeOfSaved(editor, sid)
      if (id) editor.select(id)
    },
    addCopy(containerSid, block, count) {
      const parent = nodeOfSaved(editor, containerSid)
      if (!parent) return
      const id = editor.insertStored(
        parent,
        'content',
        count,
        withNewIds(block) as unknown as StoredBlock,
      )
      editor.select(id)
    },
    deselect: () => editor.select(null),
    setDoc(change) {
      const next = change(asCustomizeDoc(savedDoc(editor)))
      // Changed sections are put back whole (new node ids): the selection follows its saved id.
      const keep = selectedId ? editor.node(selectedId)?.sid : undefined
      const lists: Record<string, TemplateSection[]> = {
        header: next.zones['root:header'] ?? [],
        main: next.content,
        footer: next.zones['root:footer'] ?? [],
      }
      editor.run(
        (tx) => {
          for (const [part, sections] of Object.entries(lists)) {
            const root = editor.doc.parts[part]
            const ids = root ? [...(tx.get(root).slots.content ?? [])] : []
            sections.forEach((section, i) => {
              const id = ids[i]
              if (!root || !id || tx.get(id).sid !== String(section.props.id)) return
              if (JSON.stringify(storedOf(editor.doc, id)) === JSON.stringify(section)) return
              remove(tx, id)
              insertStored(tx, root, 'content', i, section as unknown as StoredBlock)
            })
          }
        },
        { label: 'ai edit' },
      )
      const again = keep ? nodeOfSaved(editor, keep) : null
      if (again) editor.select(again)
    },
    addSection(block) {
      const main = editor.doc.parts.main
      if (!main) return
      const list = editor.node(main)?.slots.content ?? []
      // The page section holding the selection, if any: the new one goes after it.
      let at = selectedId
      while (at && editor.node(at)?.parent && editor.node(at)?.parent !== main)
        at = editor.node(at)?.parent ?? null
      const index = at && list.includes(at) ? list.indexOf(at) + 1 : list.length
      const id = editor.insertStored(
        main,
        'content',
        index,
        withNewIds(block) as unknown as StoredBlock,
      )
      editor.select(id)
    },
    reorder(containerSid, before, after) {
      const parent = nodeOfSaved(editor, containerSid)
      const move = movedInList(before, after)
      const id = move ? nodeOfSaved(editor, move.id) : null
      if (parent && move && id) editor.move(id, parent, 'content', move.index)
    },
  }
}
