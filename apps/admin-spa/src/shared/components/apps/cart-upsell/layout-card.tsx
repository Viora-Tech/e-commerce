import type { DrawerLayout } from '@commerce/core/cart-upsell'

type LayoutCardProps = {
  layout: DrawerLayout
  name: string
  /** One line under the name (the setup wizard's larger cards). */
  body?: string | undefined
  selected: boolean
  onPick: () => void
  /** The wizard's larger card. */
  large?: boolean | undefined
}

/** Wireframe pieces, in the admin's neutral colours (the store's colours come from its theme). */
const BAR = 'block h-1 w-full rounded-full bg-muted-foreground/25'
const BUTTON = 'mt-auto block h-2.5 w-full shrink-0 rounded-sm bg-foreground/80'

/**
 * One drawer layout as a small wireframe of the page with the drawer open (and, for Side panel,
 * the upsell column beside it), its name under it; selected with a dark border.
 */
export default function LayoutCard({
  layout,
  name,
  body,
  selected,
  onPick,
  large,
}: LayoutCardProps) {
  // Render logic
  return (
    <button
      type="button"
      aria-pressed={selected}
      onClick={onPick}
      className={`flex flex-col gap-2 rounded-lg border bg-card p-2 text-left transition-[border-color,box-shadow] ${
        selected
          ? 'border-foreground ring-1 ring-foreground'
          : 'border-line hover:border-foreground/40'
      }`}
    >
      <span
        className={`flex w-full justify-end gap-1 overflow-hidden rounded-md bg-muted/60 ${large ? 'h-36' : 'h-24'}`}
      >
        {layout === 'side' ? (
          <span className="my-1.5 flex w-1/4 flex-col gap-1 self-start rounded-sm bg-background p-1 shadow-sm">
            <Upsell />
            <Upsell />
            <Upsell />
          </span>
        ) : null}
        <span className="flex w-1/2 flex-col gap-1.5 border-l border-line bg-background p-1.5">
          <span className="block h-1 w-1/3 rounded-full bg-foreground/70" />
          <Panel layout={layout} />
        </span>
      </span>
      <span className="flex flex-col gap-0.5 px-0.5">
        <span className="text-caption font-medium text-foreground">{name}</span>
        {body ? <span className="text-caption text-muted-foreground">{body}</span> : null}
      </span>
    </button>
  )
}

/** A cart line: a square picture and two text lines. */
function Line({ dense }: { dense?: boolean }) {
  return (
    <span className="flex items-center gap-1">
      <span
        className={`shrink-0 rounded-sm bg-muted-foreground/30 ${dense ? 'size-2' : 'size-3.5'}`}
      />
      <span className="flex flex-1 flex-col gap-0.5">
        <span className="block h-0.5 w-4/5 rounded-full bg-muted-foreground/40" />
        {dense ? null : <span className="block h-0.5 w-1/2 rounded-full bg-muted-foreground/25" />}
      </span>
    </span>
  )
}

/** An upsell card: filled, with a picture, a line and an Add button. */
function Upsell({ big }: { big?: boolean }) {
  return (
    <span className="flex items-center gap-1 rounded-sm bg-muted p-0.5">
      <span
        className={`shrink-0 rounded-sm bg-muted-foreground/30 ${big ? 'size-5' : 'size-2.5'}`}
      />
      <span className="flex flex-1 flex-col gap-0.5">
        <span className="block h-0.5 w-3/4 rounded-full bg-muted-foreground/40" />
        <span className="block h-1 w-full rounded-[0.0625rem] bg-foreground/70" />
      </span>
    </span>
  )
}

/** The drawer's inside for each layout. */
function Panel({ layout }: { layout: DrawerLayout }) {
  if (layout === 'minimal') {
    return (
      <>
        <Line />
        <Line />
        <span className={BUTTON} />
      </>
    )
  }
  if (layout === 'compact') {
    return (
      <>
        <span className={BAR} />
        <Line dense />
        <Line dense />
        <Line dense />
        <Upsell />
        <span className={BUTTON} />
      </>
    )
  }
  if (layout === 'upsellFirst') {
    return (
      <>
        <span className={BAR} />
        <Upsell big />
        <Line />
        <span className={BUTTON} />
      </>
    )
  }
  return (
    <>
      <span className={BAR} />
      <Line />
      <Line />
      {layout === 'side' ? null : <Upsell />}
      <span className={BUTTON} />
    </>
  )
}
