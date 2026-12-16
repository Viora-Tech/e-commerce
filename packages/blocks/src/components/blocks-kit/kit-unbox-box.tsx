import { asSlot } from '../../slot-types'
import Picture from '../picture'
import { BOX, RIBBON, UNBOX_GREY, UNBOX_ROW, UNBOX_SCENE } from './unbox-styles'

export type KitUnboxBoxProps = {
  id?: string | undefined
  /** The Product grid whose products come out of the box. */
  content: unknown
  /** Printed on the front of the box. */
  mark?: { url?: string; alt?: string } | null | undefined
  ribbon: boolean
  /** Plain greys in place of the section's colours. */
  grey?: boolean | undefined
  /** A small label on the closed box, such as an offer. */
  tag: string
}

/**
 * The Unboxing's gift box and the products in it. The box is scenery: drawn only while the film
 * plays, its back behind the products and its front over them, so they seem to come out of it.
 */
export default function KitUnboxBox({ id, content, mark, ribbon, grey, tag }: KitUnboxBoxProps) {
  // Render logic
  const Content = asSlot(content)
  const label = tag.trim()

  return (
    <div
      data-block-id={id}
      data-slot="unbox-box"
      data-unbox="scene"
      className={grey ? `${UNBOX_SCENE} ${UNBOX_GREY}` : UNBOX_SCENE}
    >
      <div aria-hidden data-unbox="box" className={`${BOX.box} ${BOX.back}`}>
        <span className={BOX.ground} />
        <span className={BOX.shell} />
        <span className={BOX.inside} />
        <span data-unbox="lid" className={BOX.lid}>
          <span className={BOX.lidFace} />
          <span className={BOX.lidLining} />
        </span>
      </div>
      <Content className={UNBOX_ROW} minEmptyHeight={160} />
      {label ? (
        <p data-unbox="tag" className={BOX.tag}>
          {label}
        </p>
      ) : null}
      <div aria-hidden data-unbox="box" className={`${BOX.box} ${BOX.front}`}>
        <span data-unbox="glow" className={BOX.shadow} />
        <span data-unbox="glow" className={BOX.spill} />
        <span className={BOX.wall}>
          <span className={BOX.lip} />
          {mark?.url ? (
            <span className={BOX.mark}>
              <Picture image={{ url: mark.url, alt: '' }} alt="" loading="lazy" ariaHidden />
            </span>
          ) : null}
        </span>
        {ribbon
          ? RIBBON.map((part) => (
              <span key={part.moves} data-unbox={part.moves} className={part.className} />
            ))
          : null}
      </div>
    </div>
  )
}
