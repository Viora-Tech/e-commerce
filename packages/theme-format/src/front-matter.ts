/** SOURCE OF TRUTH: the front matter grammar of a `.section` file (docs/theme-format.md §1). WHAT text → typed SectionSchema + plain-words errors with line and column. Pure. */
import { autoLabel } from './labels'
import { stripComment, type Token, tokenize } from './tokens'
import {
  type BlockDef,
  type FormatError,
  type ParseResult,
  type Preset,
  OWN_SETTING_TYPES,
  SETTING_TYPES,
  type SectionSchema,
  type SelectOption,
  type SettingField,
  type SettingType,
  type SettingValue,
  type VisibleIf,
} from './types'

const TOP_KEYS = ['name', 'description', 'limit', 'settings', 'blocks', 'presets'] as const
const NAME = /^[A-Za-z_][A-Za-z0-9_]*$/
const COLOR = /^#(?:[0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/i
const NO_DEFAULT: ReadonlySet<SettingType> = new Set([
  'image',
  'video',
  'link',
  'product_list',
  'collection_list',
  'blog',
  'article',
  'page',
])
const TYPE_WORDS: Record<SettingType, string> = {
  text: 'a text',
  textarea: 'a text',
  richtext: 'a rich text',
  number: 'a number',
  range: 'a range',
  checkbox: 'a checkbox',
  select: 'a select',
  color: 'a colour',
  image: 'a picture',
  link: 'a link',
  product: 'a product',
  collection: 'a collection',
  menu: 'a menu',
  video: 'a video',
  url: 'a link',
  inline_richtext: 'a rich text',
  html: 'an HTML',
  color_scheme: 'a colour scheme',
  font_picker: 'a font',
  product_list: 'a product list',
  collection_list: 'a collection list',
  blog: 'a blog',
  article: 'an article',
  page: 'a page',
  video_url: 'a video link',
}

const capital = (s: string) => (s[0]?.toUpperCase() ?? '') + s.slice(1)

/** Raised inside one line's parse; caught per line so one bad line never hides the next. */
class LineError extends Error {
  constructor(
    readonly col: number,
    message: string,
  ) {
    super(message)
  }
}

/** Reads one line's tokens left to right. */
class Cursor {
  i = 0
  constructor(
    readonly tokens: Token[],
    readonly lineEnd: number,
  ) {}
  peek(): Token | undefined {
    return this.tokens[this.i]
  }
  next(): Token | undefined {
    return this.tokens[this.i++]
  }
  done(): boolean {
    return this.i >= this.tokens.length
  }
  col(): number {
    return this.peek()?.col ?? this.lineEnd
  }
  isPunct(p: string): boolean {
    const t = this.peek()
    return t?.kind === 'punct' && t.value === p
  }
  isWord(w: string): boolean {
    const t = this.peek()
    return t?.kind === 'word' && t.value === w
  }
  expectPunct(p: string, what: string): void {
    if (!this.isPunct(p)) throw new LineError(this.col(), `Expected "${p}" ${what}.`)
    this.i++
  }
  expectWord(what: string): Token & { kind: 'word' } {
    const t = this.peek()
    if (t?.kind !== 'word') throw new LineError(this.col(), `Expected ${what}.`)
    this.i++
    return t
  }
  expectString(what: string): string {
    const t = this.peek()
    if (t?.kind !== 'string') throw new LineError(this.col(), `Expected ${what} in double quotes.`)
    this.i++
    return t.value
  }
  expectNumber(what: string): number {
    const t = this.peek()
    if (t?.kind !== 'number') throw new LineError(this.col(), `Expected ${what}.`)
    this.i++
    return t.value
  }
  value(what: string): { value: SettingValue; token: Token } {
    const t = this.next()
    if (!t || t.kind === 'punct') throw new LineError(t?.col ?? this.lineEnd, `Expected ${what}.`)
    if (t.kind === 'word' && (t.value === 'true' || t.value === 'false'))
      return { value: t.value === 'true', token: t }
    return { value: t.value, token: t }
  }
}

function lineTokens(text: string): Cursor {
  const { tokens, error } = tokenize(text)
  if (error) throw new LineError(error.col, error.message)
  return new Cursor(tokens, text.length)
}

/** `select(...)` items: `value` or `value "Label"`, comma separated. */
function selectOptions(c: Cursor): SelectOption[] {
  const options: SelectOption[] = []
  while (!c.isPunct(')')) {
    const t = c.next()
    if (!t || t.kind === 'punct')
      throw new LineError(
        t?.col ?? c.lineEnd,
        'Expected a choice, like select(left, center, right).',
      )
    const value = t.value
    const label = c.peek()?.kind === 'string' ? c.expectString('a label') : autoLabel(String(value))
    if (options.some((o) => String(o.value) === String(value)))
      throw new LineError(t.col, `The choice "${value}" is listed twice.`)
    options.push({ value, label })
    if (c.isPunct(',')) c.next()
    else if (!c.isPunct(')')) throw new LineError(c.col(), 'Separate the choices with commas.')
  }
  if (options.length === 0)
    throw new LineError(c.col(), 'A select needs at least one choice: select(a, b).')
  return options
}

/** `range(min..max, step N, unit "px")` and `number(min..max)`. */
function rangeArgs(c: Cursor, field: SettingField): void {
  field.min = c.expectNumber('the smallest number, like 0..100')
  c.expectPunct('..', 'between the smallest and largest number (0..100)')
  field.max = c.expectNumber('the largest number, like 0..100')
  if (field.max <= field.min)
    throw new LineError(c.col(), 'The largest number must be bigger than the smallest.')
  while (c.isPunct(',')) {
    c.next()
    const opt = c.expectWord('step or unit')
    if (opt.value === 'step') {
      field.step = c.expectNumber('a step size, like step 5')
      if (field.step <= 0) throw new LineError(opt.col, 'The step must be more than 0.')
    } else if (opt.value === 'unit') field.unit = c.expectString('a unit, like unit "px"')
    else throw new LineError(opt.col, `"${opt.value}" is not a range option. Use step or unit.`)
  }
}

/** Why `value` cannot be this field's value, or null when it can. */
export function valueProblem(field: SettingField, value: SettingValue): string | null {
  const t = field.type
  const kind = TYPE_WORDS[t]
  if (NO_DEFAULT.has(t))
    return `${capital(kind)} setting cannot have a default; the merchant picks it.`
  if (t === 'checkbox')
    return typeof value === 'boolean' ? null : 'The default for a checkbox must be true or false.'
  if (t === 'number' || t === 'range') {
    if (typeof value !== 'number') return `The default for ${kind} setting must be a number.`
    if (
      field.min !== undefined &&
      field.max !== undefined &&
      (value < field.min || value > field.max)
    )
      return `The default ${value} is outside ${field.min}..${field.max}.`
    return null
  }
  if (t === 'select') {
    const ok = field.options?.some((o) => String(o.value) === String(value))
    return ok
      ? null
      : `"${value}" is not one of the choices (${field.options?.map((o) => o.value).join(', ')}).`
  }
  if (typeof value !== 'string')
    return `The default for ${kind} setting must be text in double quotes.`
  if (t === 'color' && value !== '' && !COLOR.test(value))
    return 'A colour must look like "#1a2b3c".'
  return null
}

/** One `name: type(args) = default, option…` line. */
function settingLine(text: string, line: number): SettingField {
  const c = lineTokens(text)
  const name = c.expectWord('a setting name')
  if (!NAME.test(name.value))
    throw new LineError(
      name.col,
      `"${name.value}" cannot be a name. Use letters, numbers and _ and start with a letter.`,
    )
  c.expectPunct(':', 'after the setting name')
  const typeTok = c.peek()
  if (typeTok?.kind !== 'word')
    throw new LineError(
      c.col(),
      `Expected a setting type after "${name.value}:". Use one of: ${OWN_SETTING_TYPES.join(', ')}.`,
    )
  c.next()
  if (!(SETTING_TYPES as readonly string[]).includes(typeTok.value))
    throw new LineError(
      typeTok.col,
      `"${typeTok.value}" is not a setting type. Use one of: ${OWN_SETTING_TYPES.join(', ')}.`,
    )
  const type = typeTok.value as SettingType
  const field: SettingField = { key: name.value, type, label: autoLabel(name.value), line }
  if (c.isPunct('(')) {
    const open = c.next() as Token
    if (type === 'select') field.options = selectOptions(c)
    else if (type === 'range' || type === 'number') rangeArgs(c, field)
    else
      throw new LineError(
        open.col,
        `${capital(TYPE_WORDS[type])} setting takes nothing in brackets.`,
      )
    c.expectPunct(')', 'to close the brackets')
  } else if (type === 'select')
    throw new LineError(
      c.col(),
      'A select needs its choices in brackets: select(left, center, right).',
    )
  else if (type === 'range')
    throw new LineError(c.col(), 'A range needs its limits in brackets: range(0..100).')
  if (c.isPunct('=')) {
    c.next()
    const { value, token } = c.value('a default value after "="')
    if (type === 'text' || type === 'textarea' || type === 'richtext' || type === 'color')
      if (token.kind !== 'string')
        throw new LineError(
          token.col,
          `The default for ${TYPE_WORDS[type]} setting must be text in double quotes.`,
        )
    const problem = valueProblem(field, value)
    if (problem) throw new LineError(token.col, problem)
    field.default = value
  }
  while (c.isPunct(',')) {
    c.next()
    const opt = c.expectWord('an option: label, info, placeholder or when')
    if (opt.value === 'label') field.label = c.expectString('the label')
    else if (opt.value === 'info') field.info = c.expectString('the help text')
    else if (opt.value === 'placeholder') field.placeholder = c.expectString('the placeholder')
    else if (opt.value === 'when') field.visibleIf = whenClause(c)
    else
      throw new LineError(
        opt.col,
        `"${opt.value}" is not an option. Use label, info, placeholder or when.`,
      )
  }
  if (!c.done()) throw new LineError(c.col(), 'Unexpected text here. Separate options with commas.')
  return field
}

function whenClause(c: Cursor): VisibleIf {
  const other = c.expectWord('the name of another setting after "when"')
  const verb = c.expectWord('is, not or set')
  if (verb.value === 'set') return { field: other.value, empty: false }
  if (verb.value !== 'is' && verb.value !== 'not')
    throw new LineError(
      verb.col,
      `"${verb.value}" is not understood. Write "when ${other.value} is value", "not value" or "set".`,
    )
  const { value } = c.value(`a value after "${verb.value}"`)
  return verb.value === 'is'
    ? { field: other.value, is: value }
    : { field: other.value, not: value }
}

/** `max N`, `min N`, `label "…"`, comma separated (block lines and `blocks:`). */
function blockOptions(c: Cursor, allowed: readonly string[]): Record<string, number | string> {
  const out: Record<string, number | string> = {}
  while (!c.done()) {
    const opt = c.expectWord(allowed.join(' or '))
    if (!allowed.includes(opt.value))
      throw new LineError(
        opt.col,
        `"${opt.value}" is not understood here. Use ${allowed.join(', ')}.`,
      )
    if (opt.value === 'label') out.label = c.expectString('the label')
    else {
      const n = c.expectNumber(`a whole number after ${opt.value}`)
      if (!Number.isInteger(n) || n < 0)
        throw new LineError(opt.col, `${opt.value} needs a whole number, 0 or more.`)
      out[opt.value] = n
    }
    if (c.isPunct(',')) c.next()
    else if (!c.done()) throw new LineError(c.col(), 'Separate the options with commas.')
  }
  return out
}

/** A top-level value: quoted text, or the rest of the line as it is. */
function plainValue(rest: string, col: number): string {
  const t = rest.trim()
  if (!t.startsWith('"')) return t
  const c = lineTokens(rest)
  const s = c.expectString('text')
  if (!c.done()) throw new LineError(col + c.col(), 'Unexpected text after the closing quote.')
  return s
}

type Scope = 'top' | 'settings' | 'blocks' | 'presets'

/**
 * Parses front matter text (the lines between the two `---`). `firstLine` is the file line the
 * text starts on, so errors point into the whole file. Never throws: every problem is in `errors`.
 */
export function parseFrontMatter(text: string, firstLine = 1): ParseResult {
  const schema: SectionSchema = { name: '', settings: [], blocks: [], presets: [] }
  const errors: FormatError[] = []
  const seenTop = new Set<string>()
  let scope: Scope = 'top'
  let block: BlockDef | null = null
  let preset: Preset | null = null
  const lines = text.split(/\r?\n/)

  const handle = (raw: string, index: number) => {
    const line = firstLine + index
    const lead = /^[ \t]*/.exec(raw)?.[0] ?? ''
    const body = stripComment(raw.slice(lead.length)).trimEnd()
    if (!body) return
    /** Records a problem on this line; returns false so a branch can `return fail(…)`. */
    const fail = (col: number, message: string) => {
      errors.push({ line, column: col + 1, message })
      return false
    }
    if (lead.includes('\t')) return fail(lead.indexOf('\t'), 'Indent with spaces, not tabs.')
    const indent = lead.length
    if (indent % 2 !== 0) return fail(indent, 'Indent with 2 spaces per level.')
    try {
      if (indent === 0) {
        block = null
        preset = null
        scope = 'top'
        const m = /^([A-Za-z_][A-Za-z0-9_]*)\s*:(.*)$/.exec(body)
        if (!m) return fail(0, 'Expected "key: value" here, like name: Hero.')
        const key = m[1] as string
        const rest = m[2] as string
        const restCol = body.length - rest.length
        if (!(TOP_KEYS as readonly string[]).includes(key))
          return fail(0, `"${key}" is not a key here. Use one of: ${TOP_KEYS.join(', ')}.`)
        if (seenTop.has(key)) return fail(0, `"${key}" is listed twice.`)
        seenTop.add(key)
        if (key === 'name' || key === 'description') {
          const v = plainValue(rest, restCol)
          if (!v) return fail(restCol, `Write the section's ${key} after "${key}:".`)
          schema[key] = v
        } else if (key === 'limit') {
          const n = Number(rest.trim())
          if (!Number.isInteger(n) || n < 1)
            return fail(restCol, 'limit needs a whole number, 1 or more.')
          schema.limit = n
        } else {
          scope = key as Scope
          if (key === 'blocks') {
            const opts = blockOptions(lineTokens(rest), ['max'])
            if (typeof opts.max === 'number') schema.maxBlocks = opts.max
          } else if (rest.trim())
            return fail(
              restCol,
              `Nothing goes after "${key}:" on the same line. Put each item on its own line below, 2 spaces in.`,
            )
        }
        return
      }
      const shift = (e: unknown) => {
        if (e instanceof LineError) throw new LineError(e.col + indent, e.message)
        throw e
      }
      if (indent === 2) {
        if (scope === 'settings') {
          try {
            schema.settings.push(settingLine(body, line))
          } catch (e) {
            shift(e)
          }
        } else if (scope === 'blocks') {
          try {
            block = blockLine(body, line)
            schema.blocks.push(block)
          } catch (e) {
            shift(e)
          }
        } else if (scope === 'presets') {
          try {
            preset = presetLine(body, line)
            schema.presets.push(preset)
          } catch (e) {
            shift(e)
          }
        } else
          return fail(
            indent,
            'This line is indented, but it is not under settings:, blocks: or presets:.',
          )
        return
      }
      if (indent === 4) {
        try {
          if (scope === 'blocks' && block)
            (block as BlockDef).settings.push(settingLine(body, line))
          else if (scope === 'presets' && preset) presetSetting(body, preset as Preset)
          else return fail(indent, 'This line is indented too far. Use 2 spaces for each level.')
        } catch (e) {
          shift(e)
        }
        return
      }
      fail(indent, 'This line is indented too far. Use 2 spaces for each level.')
    } catch (e) {
      if (e instanceof LineError) fail(e.col, e.message)
      else throw e
    }
  }
  for (const [index, raw] of lines.entries()) handle(raw, index)

  if (!schema.name)
    errors.push({
      line: firstLine,
      column: 1,
      message: 'Every section needs a name. Add a line like: name: Hero',
    })
  checkSchema(schema, errors)
  errors.sort((a, b) => a.line - b.line || a.column - b.column)
  return { schema, errors }
}

function blockLine(text: string, line: number): BlockDef {
  const c = lineTokens(text)
  const name = c.expectWord('a block kind, like question:')
  if (!NAME.test(name.value))
    throw new LineError(
      name.col,
      `"${name.value}" cannot be a block kind. Use letters, numbers and _.`,
    )
  c.expectPunct(':', 'after the block kind')
  const opts = blockOptions(c, ['max', 'min', 'label'])
  const def: BlockDef = {
    type: name.value,
    label: typeof opts.label === 'string' ? opts.label : autoLabel(name.value),
    settings: [],
    line,
  }
  if (typeof opts.max === 'number') def.max = opts.max
  if (typeof opts.min === 'number') def.min = opts.min
  return def
}

/** `- Name` or `- Name: kind, kind`; quote the name if it holds a ":". */
function presetLine(text: string, line: number): Preset {
  if (!text.startsWith('- '))
    throw new LineError(0, 'Each preset starts with "- ", like: - FAQ: question, question')
  const rest = text.slice(2)
  let name: string
  let after = ''
  let afterCol = 2
  if (rest.trimStart().startsWith('"')) {
    const c = lineTokens(rest)
    name = c.expectString('the preset name')
    const t = c.peek()
    if (t) {
      if (!(t.kind === 'punct' && t.value === ':'))
        throw new LineError(
          2 + t.col,
          'After the preset name write ":" and the blocks it starts with.',
        )
      after = rest.slice(t.end)
      afterCol = 2 + t.end
    }
  } else {
    const colon = rest.indexOf(':')
    name = (colon === -1 ? rest : rest.slice(0, colon)).trim()
    if (colon !== -1) {
      after = rest.slice(colon + 1)
      afterCol = 2 + colon + 1
    }
  }
  if (!name) throw new LineError(2, 'The preset needs a name after "- ".')
  const blocks: string[] = []
  if (after.trim()) {
    const c = lineTokens(after)
    while (!c.done()) {
      try {
        blocks.push(c.expectWord('a block kind').value)
      } catch (e) {
        if (e instanceof LineError) throw new LineError(afterCol + e.col, e.message)
        throw e
      }
      if (c.isPunct(',')) c.next()
      else if (!c.done())
        throw new LineError(afterCol + c.col(), 'Separate the block kinds with commas.')
    }
  }
  return { name, blocks, settings: {}, line }
}

/** A preset's `name = value` line. */
function presetSetting(text: string, preset: Preset): void {
  const c = lineTokens(text)
  const name = c.expectWord('a setting name, like heading = "Summer sale"')
  c.expectPunct('=', `after "${name.value}"`)
  const { value } = c.value('a value')
  if (!c.done()) throw new LineError(c.col(), 'Unexpected text after the value.')
  preset.settings[name.value] = value
}

/** Checks that need the whole schema: duplicates, `when` names, presets. */
function checkSchema(schema: SectionSchema, errors: FormatError[]): void {
  const checkFields = (fields: SettingField[], where: string) => {
    const seen = new Set<string>()
    for (const f of fields) {
      if (seen.has(f.key))
        errors.push({
          line: f.line,
          column: 1,
          message: `"${f.key}" is listed twice${where}. Each setting needs its own name.`,
        })
      seen.add(f.key)
    }
    for (const f of fields)
      if (f.visibleIf && !seen.has(f.visibleIf.field))
        errors.push({
          line: f.line,
          column: 1,
          message: `"when ${f.visibleIf.field}": there is no setting called "${f.visibleIf.field}"${where}.`,
        })
  }
  checkFields(schema.settings, '')
  const kinds = new Set<string>()
  for (const b of schema.blocks) {
    if (kinds.has(b.type))
      errors.push({
        line: b.line,
        column: 1,
        message: `The block kind "${b.type}" is listed twice.`,
      })
    kinds.add(b.type)
    if (b.min !== undefined && b.max !== undefined && b.min > b.max)
      errors.push({ line: b.line, column: 1, message: `"${b.type}": min is bigger than max.` })
    checkFields(b.settings, ` in the "${b.type}" block`)
  }
  for (const p of schema.presets) {
    for (const kind of p.blocks)
      if (!kinds.has(kind))
        errors.push({
          line: p.line,
          column: 1,
          message: `Preset "${p.name}": there is no block kind called "${kind}".`,
        })
    if (schema.maxBlocks !== undefined && p.blocks.length > schema.maxBlocks)
      errors.push({
        line: p.line,
        column: 1,
        message: `Preset "${p.name}" has ${p.blocks.length} blocks, more than max ${schema.maxBlocks}.`,
      })
    for (const [key, value] of Object.entries(p.settings)) {
      const f = schema.settings.find((s) => s.key === key)
      const problem = f ? valueProblem(f, value) : `there is no setting called "${key}"`
      if (problem)
        errors.push({ line: p.line, column: 1, message: `Preset "${p.name}": ${problem}` })
    }
  }
}
