import type { ComponentType } from 'react'
import ButtonPanel from './button-panel'
import ColumnsPanel from './columns-panel'
import GroupPanel from './group-panel'
import HeadingPanel from './heading-panel'
import ImageTextPanel from './image-text-panel'
import type { PanelFields } from './panel-field'
import RelatedPanel from './related-panel'
import SignupPanel from './signup-panel'
import SlidePanel from './slide-panel'
import SlideshowPanel from './slideshow-panel'
import TabsPanel from './tabs-panel'
import TestimonialsPanel from './testimonials-panel'

type BlockPanelProps = {
  type: string
  /** The block's own fields as Puck drew them, the ones that apply now. */
  fields: PanelFields
}

/** One panel per type of `PANEL_FIELDS` (`lib/customize-block-panels.ts`). */
const PANELS: Record<string, ComponentType<{ fields: PanelFields }>> = {
  BlocksButton: ButtonPanel,
  BlocksHeading: HeadingPanel,
  BlocksGroup: GroupPanel,
  KitColumns: ColumnsPanel,
  KitTabs: TabsPanel,
  BlocksSlideshow: SlideshowPanel,
  BlocksSlide: SlidePanel,
  BlocksTestimonials: TestimonialsPanel,
  BlocksRelatedProducts: RelatedPanel,
  BlocksEmailSignup: SignupPanel,
  BlocksImageWithText: ImageTextPanel,
}

/** The short panel of a much used block (Figma frames 92 to 101); nothing for any other. */
export default function BlockPanel({ type, fields }: BlockPanelProps) {
  // Early returns
  const Panel = Object.hasOwn(PANELS, type) ? PANELS[type] : undefined
  if (!Panel) return null

  return (
    <div className="flex flex-col gap-3.5">
      <Panel fields={fields} />
    </div>
  )
}
