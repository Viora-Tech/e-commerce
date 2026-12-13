'use client'

import { Component, type ReactNode } from 'react'

type SectionPreviewGuardProps = {
  children: ReactNode
  /** The section threw while drawing: the preview shows its fallback instead. */
  onError: () => void
}

/**
 * Keeps a section that cannot draw outside a store (it needs the page, an app, a browser API
 * the preview lacks) from taking the Add popover down with it: it reports and draws nothing.
 */
export default class SectionPreviewGuard extends Component<
  SectionPreviewGuardProps,
  { failed: boolean }
> {
  state = { failed: false }

  static getDerivedStateFromError() {
    return { failed: true }
  }

  componentDidCatch() {
    this.props.onError()
  }

  render() {
    return this.state.failed ? null : this.props.children
  }
}
