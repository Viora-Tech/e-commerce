/**
 * SOURCE OF TRUTH: section rich text (HTML, as saved) in the admin's Lexical editor. WHAT
 * `htmlToLexical` reads the HTML the richtext allow-list keeps (paragraphs, h2 to h4, quotes,
 * lists, links, line breaks, rules, images, B/I/U/S) into a Lexical document; the editor's output
 * goes back with `lexicalToHtml` (`@commerce/blocks/lexical-html`), so the section still saves
 * HTML. WHY: no `@lexical/html` package; this is the small subset sections use. Browser only
 * (DOMParser).
 */
import {
  IS_BOLD,
  IS_ITALIC,
  IS_STRIKETHROUGH,
  IS_UNDERLINE,
  type RichTextValue,
  type SerializedNode,
} from '@commerce/richtext'

const element = (type: string, children: SerializedNode[], extra: Record<string, unknown> = {}) =>
  ({
    type,
    version: 1,
    children,
    direction: 'ltr',
    format: '',
    indent: 0,
    ...extra,
  }) as SerializedNode

const text = (value: string, format: number) =>
  ({
    type: 'text',
    version: 1,
    text: value,
    format,
    detail: 0,
    mode: 'normal',
    style: '',
  }) as SerializedNode

const MARKS: Record<string, number> = {
  STRONG: IS_BOLD,
  B: IS_BOLD,
  EM: IS_ITALIC,
  I: IS_ITALIC,
  U: IS_UNDERLINE,
  S: IS_STRIKETHROUGH,
  DEL: IS_STRIKETHROUGH,
  STRIKE: IS_STRIKETHROUGH,
}

/** Inline content: text with its marks, links, line breaks, pictures. */
function inline(node: Node, format: number): SerializedNode[] {
  if (node.nodeType === 3) {
    const value = (node.textContent ?? '').replace(/\s+/g, ' ')
    return value ? [text(value, format)] : []
  }
  if (node.nodeType !== 1) return []
  const el = node as Element
  const kids = () => [...el.childNodes].flatMap((c) => inline(c, format | (MARKS[el.tagName] ?? 0)))
  switch (el.tagName) {
    case 'BR':
      return [{ type: 'linebreak', version: 1 } as SerializedNode]
    case 'A':
      return [
        element('link', kids(), {
          url: el.getAttribute('href') ?? '',
          rel: el.getAttribute('rel'),
          target: el.getAttribute('target'),
          title: null,
        }),
      ]
    case 'IMG': {
      const width = Number(el.getAttribute('width'))
      return [
        {
          type: 'image',
          version: 1,
          src: el.getAttribute('src') ?? '',
          altText: el.getAttribute('alt') ?? '',
          width: width > 0 ? width : 0,
          showCaption: false,
        } as SerializedNode,
      ]
    }
    default:
      return kids()
  }
}

const paragraph = (children: SerializedNode[]) =>
  element('paragraph', children, { textFormat: 0, textStyle: '' })

/** Block content: paragraphs, headings, quotes, lists, rules; loose inline text gets a paragraph. */
function blocks(parent: Element): SerializedNode[] {
  const out: SerializedNode[] = []
  let loose: SerializedNode[] = []
  const flush = () => {
    if (loose.some((n) => n.type !== 'text' || (n.text as string).trim()))
      out.push(paragraph(loose))
    loose = []
  }
  for (const child of [...parent.childNodes]) {
    const tag = child.nodeType === 1 ? (child as Element).tagName : ''
    const el = child as Element
    if (tag === 'P' || tag === 'DIV') {
      flush()
      out.push(paragraph(inline(el, 0)))
    } else if (/^H[1-6]$/.test(tag)) {
      flush()
      const level = Number(tag[1])
      out.push(element('heading', inline(el, 0), { tag: `h${Math.min(Math.max(level, 2), 4)}` }))
    } else if (tag === 'BLOCKQUOTE') {
      flush()
      out.push(
        element(
          'quote',
          [...el.childNodes].flatMap((c) => inline(c, 0)),
        ),
      )
    } else if (tag === 'UL' || tag === 'OL') {
      flush()
      const items = [...el.children]
        .filter((li) => li.tagName === 'LI')
        .map((li, i) => element('listitem', inline(li, 0), { value: i + 1 }))
      out.push(
        element('list', items, {
          listType: tag === 'OL' ? 'number' : 'bullet',
          start: 1,
          tag: tag.toLowerCase(),
        }),
      )
    } else if (tag === 'HR') {
      flush()
      out.push({ type: 'horizontalrule', version: 1 } as SerializedNode)
    } else loose.push(...inline(child, 0))
  }
  flush()
  return out
}

/** Saved section HTML as a Lexical document (an empty one for no text). */
export function htmlToLexical(html: string): RichTextValue {
  const doc = new DOMParser().parseFromString(`<body>${html}</body>`, 'text/html')
  return { root: element('root', blocks(doc.body)) } as unknown as RichTextValue
}
