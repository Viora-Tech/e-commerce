import type { DESIGN_PALETTES } from '@commerce/core/cart-upsell'

type PresetSwatchProps = {
  name: string
  palette: (typeof DESIGN_PALETTES)[keyof typeof DESIGN_PALETTES]
  selected: boolean
  onPick: () => void
  /** The wizard's larger card with a little drawer drawn in it. */
  large?: boolean | undefined
}

/**
 * One look as a small drawer drawing in its own colours (the page dimmed, the panel with two
 * lines, the bar and the button), with its name under it.
 */
export default function PresetSwatch({
  name,
  palette,
  selected,
  onPick,
  large,
}: PresetSwatchProps) {
  // Render logic
  return (
    <button
      type="button"
      aria-pressed={selected}
      onClick={onPick}
      className={`flex flex-col gap-2 rounded-lg border p-2 text-left transition-[border-color,box-shadow] ${
        selected
          ? 'border-foreground ring-1 ring-foreground'
          : 'border-line hover:border-foreground/40'
      }`}
    >
      <span
        className={`flex w-full overflow-hidden rounded-md ${large ? 'h-36' : 'h-16'}`}
        style={{ background: `${palette.overlay}55` }}
      >
        <span className="w-2/5" />
        <span
          className="flex flex-1 flex-col gap-1.5 p-2"
          style={{ background: palette.background }}
        >
          <span className="h-1.5 w-1/2 rounded-full" style={{ background: palette.text }} />
          <span className="h-1 w-full rounded-full" style={{ background: palette.line }}>
            <span className="block h-full w-3/5 rounded-full" style={{ background: palette.bar }} />
          </span>
          {large ? (
            <>
              <span className="mt-1 h-6 w-full rounded" style={{ background: palette.line }} />
              <span className="h-6 w-full rounded" style={{ background: palette.line }} />
            </>
          ) : null}
          <span className="mt-auto h-2.5 w-full rounded" style={{ background: palette.accent }} />
        </span>
      </span>
      <span className="text-caption font-medium">{name}</span>
    </button>
  )
}
