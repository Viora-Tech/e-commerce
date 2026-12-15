/** The templates whose blocks need nothing from their route, so one can be drawn on its own. */
export const LATER_TEMPLATES: ReadonlySet<string> = new Set(['home', 'page'])

type Block = { type: string; props: Record<string, unknown> }

const isBlock = (value: unknown): value is Block => {
  const block = value as Block | null
  return typeof block?.type === 'string' && typeof block.props === 'object' && block.props !== null
}

/**
 * The blocks with these ids anywhere in a page's sections, in page order. Nothing hidden, and
 * nothing inside something hidden, is found; a found block is not searched further. Pure.
 */
export function findBlocks<T extends { type: string }>(
  content: readonly T[],
  ids: ReadonlySet<string>,
): T[] {
  return content.flatMap((item) => {
    if (!isBlock(item) || item.props._hidden === true) return []
    if (typeof item.props.id === 'string' && ids.has(item.props.id)) return [item]
    return Object.values(item.props).flatMap((value) =>
      Array.isArray(value) && value.some(isBlock) ? findBlocks(value as T[], ids) : [],
    )
  })
}
