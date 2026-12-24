import type { JSX } from 'solid-js'
import { splitProps } from 'solid-js'

/**
 * Solid twin of packages/ui/src/lib/icon.tsx: the same `defineIcon(glyph, name, weight)` so
 * packages/ui/src/icons.tsx (the admin's one icon list) is reused as it is; vite.config.ts swaps
 * this file in for the React one. A glyph is Hugeicons data (`[tag, attrs][]`); its markup is
 * built once per glyph and stroke, then set as the svg's innerHTML (no per-path components).
 */
export type IconWeight = 'thin' | 'light' | 'regular' | 'bold' | 'fill' | 'duotone'
type Glyph = readonly (readonly [string, Readonly<Record<string, string | number>>])[]

export type IconProps = Omit<JSX.SvgSVGAttributes<SVGSVGElement>, 'stroke-width'> & {
  size?: number | string
  strokeWidth?: number | string
  weight?: IconWeight
  /** React-style name some reused call sites pass; same as `class`. */
  className?: string
}

export type IconComponent = (props: IconProps) => JSX.Element

/* Same strokes as the React icons: screen-pixel lines (styles.css), 1.25 normal, 1.75 heavy. */
const STROKE = 1.25
const HEAVY_STROKE = 1.75

function strokeFor(weight: IconWeight, strokeWidth: number | string | undefined): number {
  if (strokeWidth !== undefined) return Number(strokeWidth)
  return weight === 'bold' || weight === 'fill' ? HEAVY_STROKE : STROKE
}

const kebab = (key: string) => key.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)
const markupCache = new WeakMap<Glyph, Map<number, string>>()

function markup(glyph: Glyph, stroke: number): string {
  let byStroke = markupCache.get(glyph)
  if (!byStroke) {
    byStroke = new Map()
    markupCache.set(glyph, byStroke)
  }
  let html = byStroke.get(stroke)
  if (html === undefined) {
    html = glyph
      .map(([tag, attrs]) => {
        const parts = Object.entries(attrs)
          .filter(([k]) => k !== 'key')
          .map(([k, v]) => {
            const value = k === 'strokeWidth' ? stroke : v
            return `${kebab(k)}="${String(value)}"`
          })
        // Like HugeiconsIcon: a stroke width also sets the stroke colour on every element.
        if (!('strokeWidth' in attrs)) parts.push(`stroke-width="${stroke}"`)
        if (!('stroke' in attrs)) parts.push('stroke="currentColor"')
        return `<${tag} ${parts.join(' ')}/>`
      })
      .join('')
    byStroke.set(stroke, html)
  }
  return html
}

export function defineIcon(glyph: Glyph, _name: string, weight: IconWeight = 'regular') {
  return function Icon(props: IconProps) {
    const [own, rest] = splitProps(props, ['size', 'strokeWidth', 'weight', 'className', 'class'])
    const stroke = () => strokeFor(own.weight ?? weight, own.strokeWidth)
    return (
      <svg
        xmlns="http://www.w3.org/2000/svg"
        viewBox="0 0 24 24"
        width={own.size ?? 20}
        height={own.size ?? 20}
        fill="none"
        color="currentColor"
        aria-hidden="true"
        class={own.class ?? own.className}
        innerHTML={markup(glyph, stroke())}
        {...rest}
      />
    )
  }
}

export function definePath(paths: readonly string[], _name: string, options?: { fill?: string }) {
  return function Icon(props: IconProps) {
    const [own, rest] = splitProps(props, ['size', 'strokeWidth', 'weight', 'className', 'class'])
    return (
      <svg
        xmlns="http://www.w3.org/2000/svg"
        viewBox="0 0 24 24"
        width={own.size ?? 20}
        height={own.size ?? 20}
        fill="none"
        stroke="currentColor"
        stroke-width={Number(own.strokeWidth ?? STROKE)}
        stroke-linecap="round"
        stroke-linejoin="round"
        aria-hidden="true"
        class={own.class ?? own.className}
        {...rest}
      >
        {paths.map((d) => (
          <path d={d} />
        ))}
        {options?.fill ? <path d={options.fill} fill="currentColor" stroke="none" /> : null}
      </svg>
    )
  }
}
