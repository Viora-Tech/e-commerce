/** Fills `{name}` slots: fill('{n} to ship', { n: 6 }) -> "6 to ship". */
export function fill(template: string, vars: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (_, key: string) => String(vars[key] ?? ''))
}
