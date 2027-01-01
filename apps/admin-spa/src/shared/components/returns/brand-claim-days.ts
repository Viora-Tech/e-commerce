const DAY = 24 * 60 * 60 * 1000

/** Whole days from one moment to a later one. */
export const daysBetween = (from: Date | string, to: Date | string): number =>
  Math.max(0, Math.floor((new Date(to).getTime() - new Date(from).getTime()) / DAY))
