import {
  type CustomFormField,
  type CustomFormSettings,
  type FormStatus,
  keyFromLabel,
} from '@commerce/plugin-forms/types'

/** One field while it is edited: `id` keeps it in place while dragging; `saved` locks its key. */
export type DraftField = CustomFormField & { id: string; saved: boolean; keyEdited: boolean }

export type FormDraft = {
  title: string
  slug: string
  slugEdited: boolean
  description: string
  status: FormStatus
  fields: DraftField[]
  settings: CustomFormSettings
}

type SavedForm = {
  title: string
  slug: string
  description: string
  status: FormStatus
  fields: CustomFormField[]
  settings: CustomFormSettings
}

const newUid = () => Math.random().toString(36).slice(2, 10)

/** The builder's working copy of a saved form. Saved keys never change: answers are filed under them. */
export function draftOf(form: SavedForm): FormDraft {
  return {
    title: form.title,
    slug: form.slug,
    slugEdited: true,
    description: form.description,
    status: form.status,
    fields: form.fields.map((f) => ({ ...f, id: newUid(), saved: true, keyEdited: true })),
    settings: form.settings,
  }
}

export function newField(): DraftField {
  return {
    id: newUid(),
    key: '',
    label: '',
    type: 'text',
    required: false,
    saved: false,
    keyEdited: false,
  }
}

/** A label change also renames a new field's key, until the key is typed by hand. */
export function withLabel(field: DraftField, label: string): DraftField {
  return field.saved || field.keyEdited
    ? { ...field, label }
    : { ...field, label, key: keyFromLabel(label) }
}

/** What the API saves: the fields without the builder's own markers. */
export function payloadOf(d: FormDraft) {
  return {
    title: d.title,
    slug: d.slug,
    description: d.description,
    status: d.status,
    settings: d.settings,
    fields: d.fields.map(({ id: _id, saved: _s, keyEdited: _k, ...f }) => ({
      ...f,
      key: f.key || keyFromLabel(f.label),
    })),
  }
}

/** True when the draft differs from the saved form. */
export const isDirty = (d: FormDraft, saved: SavedForm) =>
  JSON.stringify(payloadOf(d)) !== JSON.stringify(payloadOf(draftOf(saved)))
