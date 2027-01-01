import type { Level } from './role-access'

/** The summary's hollow dot for Off ("○ 20 off"): nothing granted. */
export const LEVEL_DOT: Record<Level, string> = {
  allowed: 'bg-success',
  ask: 'bg-warning',
  off: 'border border-muted-foreground/70',
}

/** Text beside a summary dot. */
export const LEVEL_TEXT: Record<Level, string> = {
  allowed: 'text-foreground',
  ask: 'text-warning-foreground dark:text-warning',
  off: 'text-muted-foreground',
}
