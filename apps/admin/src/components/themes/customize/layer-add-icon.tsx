import { Plus } from '@commerce/ui/icons'

/**
 * The ⊕ of a Layers "Add block" row: a small ringed plus in the current colour, centred in a
 * box the size of a row's picture, so it lines up with the children's glyphs below it.
 */
export default function LayerAddIcon() {
  return (
    <span aria-hidden className="flex size-5 shrink-0 items-center justify-center">
      <span className="flex size-4 items-center justify-center rounded-full border border-current">
        <Plus className="size-2.5" />
      </span>
    </span>
  )
}
