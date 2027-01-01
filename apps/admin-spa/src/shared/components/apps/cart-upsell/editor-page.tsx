'use client'

import { defaultCartDrawerConfig } from '@commerce/core/cart-upsell'
import { Button } from '@commerce/ui/shadcn/button'
import LoadFailedState from '@/components/apps/shared/load-failed-state'
import Link from '@/components/layout/link'
import PageHeader from '@/components/layout/page-header'
import SectionPageSkeleton from '@/components/layout/section-page-skeleton'
import { cartUpsellContent } from '@/data/cart-upsell'
import { useCopy } from '@/hooks/use-copy'
import { useLoad } from '@/hooks/use-load'
import { api } from '@/lib/api-client'
import { useSearchParams } from '@/lib/navigation'
import EditorBody from './editor-body'
import type { EditorPick } from './editor-tree'

const HOME = '/apps/cart-upsell'

/** `?version=b` edits the A/B test's Version B; anything else Version A. */
const versionOf = (v: string | null): 'a' | 'b' => (v === 'b' ? 'b' : 'a')

/** Sections the home links straight to; anything else opens Rewards. */
const OPENABLE: readonly EditorPick[] = [
  'design',
  'rewards',
  'upsells',
  'addons',
  'timer',
  'notes',
  'recommendations',
  'code',
]
const sectionOf = (v: string | null): EditorPick => OPENABLE.find((s) => s === v) ?? 'rewards'

/**
 * The cart editor in Upcart's layout (`?cart=<id>`, or the main cart; `?version=b` the test
 * cart): loads the cart and hands it to `EditorBody`; first run shows Start setup instead.
 */
export default function CartUpsellEditorPage() {
  // Hooks
  const copy = useCopy(cartUpsellContent)
  const params = useSearchParams()
  const state = useLoad(
    () =>
      api.cartUpsell.state(
        params.get('cart')
          ? { cartId: params.get('cart') as string, version: 'a' }
          : { version: versionOf(params.get('version')) },
      ),
    [params.get('cart'), params.get('version')],
  )

  // Early returns
  if (state.failed) {
    return (
      <div className="flex flex-col gap-4">
        <PageHeader title={copy.editor.title} back={{ label: copy.editor.back, href: HOME }} />
        <LoadFailedState
          size="page"
          heading={copy.home.loadFailed}
          failed={state.failed}
          onRetry={state.retry}
        />
      </div>
    )
  }
  if (!state.data) return <SectionPageSkeleton cards={3} title={copy.editor.title} />
  if (!state.data.draft) {
    return (
      <div className="flex flex-col gap-4">
        <PageHeader title={copy.editor.title} back={{ label: copy.editor.back, href: HOME }} />
        <div className="flex flex-col items-start gap-3 rounded-xl border border-line bg-card p-6">
          <p className="text-body-strong">{copy.home.startTitle}</p>
          <p className="text-body text-muted-foreground">{copy.home.startBody}</p>
          <Button nativeButton={false} render={<Link href={`${HOME}/setup`} />}>
            {copy.home.start}
          </Button>
        </div>
      </div>
    )
  }

  // Render logic
  return (
    <EditorBody
      key={state.data.id ?? 'new'}
      initial={state.data.draft ?? defaultCartDrawerConfig()}
      liveConfig={state.data.live}
      version={state.data.version}
      cartId={params.get('cart') ?? state.data.id}
      role={state.data.role}
      name={state.data.name ?? ''}
      start={sectionOf(params.get('section'))}
      onRenamed={state.retry}
    />
  )
}
