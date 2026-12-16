'use client'

import type { StorePreferences } from '@commerce/core/preferences'
import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { api } from './api-client'
import { errorText } from './api-errors'

type Section = 'seo' | 'password'

const SAVED_EVENT = 'customize:preferences-saved'

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

/** What another form just saved, with this form's own unsaved parts kept. */
export function withSaved(
  form: StorePreferences,
  before: StorePreferences,
  saved: StorePreferences,
): StorePreferences {
  return {
    ...saved,
    seo: same(form.seo, before.seo) ? saved.seo : form.seo,
    password: same(form.password, before.password) ? saved.password : form.password,
  }
}

/**
 * The store's Online store › Preferences as a form with its own Save, for the editor's Page
 * settings. The home page's form and the Store settings accordion are on screen together and
 * each save sends the whole object, so a save in one is handed to the other: it can never
 * write the old values back.
 */
export function useStorePreferences(copy: { saved: string; failed: string }) {
  // Hooks
  const [state, setState] = useState<{ saved: StorePreferences; form: StorePreferences } | null>(
    null,
  )
  const [failed, setFailed] = useState(false)
  const [busy, setBusy] = useState(false)
  const [attempt, setAttempt] = useState(0)
  // biome-ignore lint/correctness/useExhaustiveDependencies: `attempt` re-runs the load on Try again.
  useEffect(() => {
    let live = true
    setFailed(false)
    api.store.getPreferences().then(
      (prefs) => live && setState({ saved: prefs, form: prefs }),
      () => live && setFailed(true),
    )
    return () => {
      live = false
    }
  }, [attempt])
  useEffect(() => {
    const handleSaved = (e: Event) => {
      const saved = (e as CustomEvent<StorePreferences>).detail
      setState((s) => (s ? { saved, form: withSaved(s.form, s.saved, saved) } : s))
    }
    window.addEventListener(SAVED_EVENT, handleSaved)
    return () => window.removeEventListener(SAVED_EVENT, handleSaved)
  }, [])

  // Event handlers
  const patch = <K extends Section>(key: K, part: Partial<StorePreferences[K]>) =>
    setState((s) => (s ? { ...s, form: { ...s.form, [key]: { ...s.form[key], ...part } } } : s))
  const discard = () => setState((s) => (s ? { ...s, form: s.saved } : s))
  const save = async () => {
    if (!state) return
    setBusy(true)
    try {
      const next = await api.store.updatePreferences(state.form)
      setState({ saved: next, form: next })
      window.dispatchEvent(new CustomEvent(SAVED_EVENT, { detail: next }))
      toast.success(copy.saved)
    } catch (err) {
      toast.error(errorText(err, copy.failed))
    } finally {
      setBusy(false)
    }
  }

  return {
    form: state?.form ?? null,
    dirty: state !== null && !same(state.form, state.saved),
    failed,
    busy,
    patch,
    discard,
    save,
    retry: () => setAttempt((n) => n + 1),
  }
}
