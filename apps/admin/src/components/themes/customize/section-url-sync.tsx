'use client'

import { useGetPuck } from '@puckeditor/core'
import { useEffect, useRef } from 'react'
import type { CustomizeDoc } from '@/lib/customize-doc'
import { useCustomizePuck } from '@/lib/customize-puck'
import { locateBlock } from '@/lib/customize-slots'

/**
 * The selected section in the address bar (`?section=<id>`, Shopify's way), so a reload or a
 * shared link opens Customize on it. Read once when the page's document loads; written on each
 * selection after that. Renders nothing; mounted once inside `<Puck>`.
 */
export default function SectionUrlSync() {
  // Hooks
  const getPuck = useGetPuck()
  const dispatch = useCustomizePuck((s) => s.dispatch)
  const selectedId = useCustomizePuck((s) => {
    const id = s.selectedItem?.props?.id
    return typeof id === 'string' ? id : null
  })
  const restored = useRef(false)

  useEffect(() => {
    const url = new URL(window.location.href)
    if (!restored.current) {
      restored.current = true
      const wanted = url.searchParams.get('section')
      const doc = getPuck().appState.data as unknown as CustomizeDoc
      const at = wanted && !selectedId ? locateBlock(doc, wanted) : null
      if (at) {
        dispatch({ type: 'setUi', ui: { itemSelector: at } })
        return
      }
    }
    if (selectedId) url.searchParams.set('section', selectedId)
    else url.searchParams.delete('section')
    if (url.href !== window.location.href)
      window.history.replaceState(window.history.state, '', url)
  }, [selectedId, dispatch, getPuck])

  // Render logic
  return null
}
