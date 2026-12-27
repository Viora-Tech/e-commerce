/**
 * `RichTextRenderer` (packages/richtext) as a string, for plain pages: the same converters, written
 * the way `renderToStaticMarkup` writes them (`richTextToHtml`), with no React. The article body on a
 * plain article page (`article.ts`). `richtext.test.ts` holds it byte-equal to `richTextToHtml`.
 *
 * Rust's copy is `apps/storefront-rs/src/pages/render/own/richtext.rs`.
 */
import { parseRichText, sanitizeHref } from '@commerce/richtext'
import { esc } from '../main-product/html'

type Node = {
  type?: unknown
  children?: Node[]
  format?: unknown
  indent?: unknown
  [k: string]: unknown
}

const HEADING_TAGS = new Set(['h1', 'h2', 'h3', 'h4', 'h5', 'h6'])
const ALIGN_VALUES = new Set(['left', 'center', 'right', 'justify', 'start', 'end'])
const ALIGN_BY_NUMBER: Record<number, string> = {
  1: 'left',
  2: 'center',
  3: 'right',
  4: 'justify',
  5: 'start',
  6: 'end',
}
const BLOCK_CHILD_TYPES = new Set(['image', 'youtube'])

function elementAlign(format: unknown): string | undefined {
  if (!format) return undefined
  if (typeof format === 'string') return ALIGN_VALUES.has(format) ? format : undefined
  if (typeof format === 'number') return ALIGN_BY_NUMBER[format]
  return undefined
}

/** React's `style` attribute for `elementStyle(node)`; empty when it has none. */
function styleAttr(node: Node): string {
  const align = elementAlign(node.format)
  const indent = typeof node.indent === 'number' && node.indent > 0 ? node.indent : 0
  const parts: string[] = []
  if (align) parts.push(`text-align:${align}`)
  if (indent) parts.push(`padding-inline-start:${indent * 2}rem`)
  return parts.length ? ` style="${esc(parts.join(';'))}"` : ''
}

function linkAttrs(node: Node): string {
  const url = sanitizeHref(typeof node.url === 'string' ? node.url : '')
  const newTab = node.target === '_blank' ? ' target="_blank" rel="noopener noreferrer"' : ''
  return ` href="${esc(url)}"${newTab}`
}

function sanitizeImageSrc(src: string): string {
  if (src.startsWith('https://') || src.startsWith('http://')) return src
  if (src.startsWith('/') && !src.startsWith('//')) return src
  return ''
}

function sanitizeCssValue(value: string): string | undefined {
  if (!value) return undefined
  if (/expression\s*\(|url\s*\(|var\s*\(|env\s*\(|\\[0-9a-fA-F]|[;{}]/i.test(value)) return undefined
  return value
}

function textOf(node: Node | undefined): string {
  if (!node) return ''
  if (typeof node.text === 'string') return node.text
  return (node.children ?? []).map(textOf).join('')
}

function renderText(text: string, format: number): string {
  let out = esc(text)
  if (!format) return out
  if (format & 1) out = `<strong>${out}</strong>`
  if (format & 2) out = `<em>${out}</em>`
  if (format & 8) out = `<u>${out}</u>`
  if (format & 4) out = `<s>${out}</s>`
  if (format & 16) out = `<code>${out}</code>`
  if (format & 32) out = `<sub>${out}</sub>`
  if (format & 64) out = `<sup>${out}</sup>`
  return out
}

/** `renderChildren`: null for no children (so a paragraph draws its `<br>`). */
function children(list: Node[] | undefined): string | null {
  return list?.length ? list.map(node).join('') : null
}

const num = (v: unknown): number | undefined => (typeof v === 'number' ? v : undefined)

function node(n: Node): string {
  const kids = () => children(n.children) ?? ''
  switch (n.type) {
    case 'root':
      return kids()
    case 'paragraph': {
      const inner = children(n.children)
      if (n.children?.some((c) => BLOCK_CHILD_TYPES.has(c.type as string)))
        return `<div${styleAttr(n)}>${inner ?? ''}</div>`
      return `<p${styleAttr(n)}>${inner ?? '<br/>'}</p>`
    }
    case 'heading': {
      const tag = typeof n.tag === 'string' && HEADING_TAGS.has(n.tag) ? n.tag : 'h2'
      return `<${tag}${styleAttr(n)}>${kids()}</${tag}>`
    }
    case 'quote':
      return `<blockquote${styleAttr(n)}>${kids()}</blockquote>`
    case 'text':
      return renderText(typeof n.text === 'string' ? n.text : '', num(n.format) ?? 0)
    case 'linebreak':
      return '<br/>'
    case 'tab':
      return '<span style="white-space:pre">\t</span>'
    case 'link':
    case 'autolink':
      return `<a${linkAttrs(n)}>${kids()}</a>`
    case 'list': {
      const tag = n.listType === 'number' ? 'ol' : 'ul'
      const start = tag === 'ol' && typeof n.start === 'number' && n.start !== 1 ? n.start : undefined
      const cls = n.listType === 'check' ? ' class="richtext-checklist"' : ''
      return `<${tag}${start !== undefined ? ` start="${start}"` : ''}${cls}${styleAttr(n)}>${kids()}</${tag}>`
    }
    case 'listitem': {
      if (typeof n.checked === 'boolean') {
        const cls = n.checked ? 'richtext-check richtext-check--done' : 'richtext-check'
        return `<li data-checked="${n.checked ? 'true' : 'false'}" class="${cls}"${styleAttr(n)}><input type="checkbox" readOnly="" tabindex="-1"${n.checked ? ' checked=""' : ''}/>${kids()}</li>`
      }
      const nested = n.children?.filter((c) => c.type === 'list')
      if (nested?.length) {
        const inline = n.children?.filter((c) => c.type !== 'list')
        return `<li class="richtext-nested"${styleAttr(n)}>${children(inline) ?? ''}${children(nested) ?? ''}</li>`
      }
      const value = num(n.value)
      return `<li${styleAttr(n)}${value !== undefined ? ` value="${value}"` : ''}>${kids()}</li>`
    }
    case 'horizontalrule':
      return '<hr/>'
    case 'table':
      return `<div class="richtext-table-wrap"><table class="richtext-table"><tbody>${kids()}</tbody></table></div>`
    case 'tablerow':
      return `<tr>${kids()}</tr>`
    case 'tablecell': {
      const tag = typeof n.headerState === 'number' && n.headerState > 0 ? 'th' : 'td'
      const colSpan = typeof n.colSpan === 'number' && n.colSpan > 1 ? ` colSpan="${n.colSpan}"` : ''
      const rowSpan = typeof n.rowSpan === 'number' && n.rowSpan > 1 ? ` rowSpan="${n.rowSpan}"` : ''
      const bg = sanitizeCssValue(typeof n.backgroundColor === 'string' ? n.backgroundColor : '')
      return `<${tag}${colSpan}${rowSpan}${bg ? ` style="${esc(`background-color:${bg}`)}"` : ''}>${kids()}</${tag}>`
    }
    case 'code': {
      const lang = typeof n.language === 'string' ? ` data-language="${esc(n.language)}"` : ''
      return `<pre${styleAttr(n)}${lang}><code>${kids()}</code></pre>`
    }
    case 'code-highlight': {
      const text = esc(typeof n.text === 'string' ? n.text : '')
      const kind =
        typeof n.highlightType === 'string' && /^[a-zA-Z0-9-]+$/.test(n.highlightType)
          ? n.highlightType
          : null
      return kind ? `<span class="richtext-token-${kind}">${text}</span>` : text
    }
    case 'mark':
      return `<mark>${kids()}</mark>`
    case 'image': {
      const src = sanitizeImageSrc(typeof n.src === 'string' ? n.src : '')
      if (!src) return ''
      const alt = typeof n.altText === 'string' ? n.altText : ''
      const width = num(n.width)
      const caption = n.showCaption && alt ? `<figcaption>${esc(alt)}</figcaption>` : ''
      return `<figure class="richtext-figure"><img src="${esc(src)}" alt="${esc(alt)}"${width !== undefined ? ` width="${width}"` : ''} loading="lazy" decoding="async"/>${caption}</figure>`
    }
    case 'youtube': {
      const id = n.videoID
      if (!(typeof id === 'string' && /^[a-zA-Z0-9_-]{6,20}$/.test(id))) return ''
      return `<div class="richtext-video"><iframe src="https://www.youtube-nocookie.com/embed/${esc(id)}" allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture" allowFullScreen="" loading="lazy" title="YouTube video"></iframe></div>`
    }
    case 'collapsible-container': {
      const title = n.children?.find((c) => c.type === 'collapsible-title')
      const content = n.children?.find((c) => c.type === 'collapsible-content')
      return `<details class="richtext-details"${n.open === true ? ' open=""' : ''}><summary>${esc(textOf(title) || 'Details')}</summary><div>${children(content?.children) ?? ''}</div></details>`
    }
    default:
      return ''
  }
}

/** `<RichTextRenderer data={parseRichText(body)} className={className} />`; '' when it draws nothing. */
export function richTextBlockHtml(body: unknown, className: string): string {
  const data = parseRichText(body) as { root?: Node } | null
  const list = data?.root?.children
  if (!list?.length) return ''
  return `<div class="${esc(className)}">${list.map(node).join('')}</div>`
}
