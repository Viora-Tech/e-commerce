/**
 * SOURCE OF TRUTH: the Card switches on a product grid (Figma frame 59). A grid's card is a tree
 * of blocks, so each switch reads and writes the block that does the work: the brand is the Card
 * title's, the second picture the Card image's, and the rating is the Card rating block itself,
 * hidden or shown. Pure.
 */
type Node = { type: string; props: Record<string, unknown> }

export type CardOption = 'brand' | 'rating' | 'secondPicture'

/** Each switch as the card has it now; null when the card has no block for it. */
export type CardOptions = Record<CardOption, boolean | null>

const nodesOf = (content: unknown): Node[] => (Array.isArray(content) ? (content as Node[]) : [])

function findIn(content: unknown, type: string): Node | null {
  for (const node of nodesOf(content)) {
    if (node.type === type) return node
    const inside = findIn(node.props?.content, type)
    if (inside) return inside
  }
  return null
}

/** The switches for a block holding a product card (a grid); null for any other block. */
export function cardOptions(props: Record<string, unknown>): CardOptions | null {
  const card = nodesOf(props.content).find((n) => n.type === 'BlocksProductCard')
  if (!card) return null
  const title = findIn([card], 'BlocksCardTitle')
  const rating = findIn([card], 'BlocksCardRating')
  const image = findIn([card], 'BlocksCardImage')
  // A picture the pointer scrubs through shows every picture already.
  const swaps = image && image.props.scrub !== true
  return {
    brand: title ? title.props.showVendor === true : null,
    rating: rating ? rating.props._hidden !== true : null,
    secondPicture: swaps ? (image.props.hover ?? 'swap') === 'swap' : null,
  }
}

const WRITES: Record<
  CardOption,
  { type: string; patch: (on: boolean) => Record<string, unknown> }
> = {
  brand: { type: 'BlocksCardTitle', patch: (on) => ({ showVendor: on }) },
  rating: { type: 'BlocksCardRating', patch: (on) => ({ _hidden: !on }) },
  secondPicture: { type: 'BlocksCardImage', patch: (on) => ({ hover: on ? 'swap' : 'none' }) },
}

/** The block's `content` with one switch set, in the first card block that has it. */
export function withCardOption(content: unknown, option: CardOption, on: boolean): Node[] {
  const { type, patch } = WRITES[option]
  let done = false
  const walk = (nodes: Node[]): Node[] =>
    nodes.map((node) => {
      if (done) return node
      if (node.type === type) {
        done = true
        return { ...node, props: { ...node.props, ...patch(on) } }
      }
      if (!Array.isArray(node.props?.content)) return node
      const inside = walk(nodesOf(node.props.content))
      return done ? { ...node, props: { ...node.props, content: inside } } : node
    })
  return walk(nodesOf(content))
}
