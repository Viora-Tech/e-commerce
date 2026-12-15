/**
 * The Email signup block's two looks: `plain` (shadcn's Input beside a Button) and `pill` (one
 * large rounded box holding both, stacked on a phone), and its topics chips. Kept whole here so
 * Tailwind finds them (`*-styles.ts` is scanned). Pure.
 */
export const SIGNUP = {
  plain: { root: 'flex flex-col gap-3', field: 'flex gap-2', input: '', button: '' },
  pill: {
    root: 'flex w-full flex-col gap-3',
    field:
      'flex items-center gap-2 rounded-full border border-solid border-[color-mix(in_srgb,var(--foreground)_20%,transparent)] bg-[color-mix(in_srgb,var(--foreground)_6%,transparent)] p-1 focus-within:border-(--foreground) focus-within:shadow-[0_0_0_0.1875rem_color-mix(in_srgb,var(--foreground)_18%,transparent)] motion-safe:transition-[border-color,box-shadow] max-md:flex-col max-md:items-stretch max-md:rounded-(--radius) max-md:p-2',
    input:
      'h-12! flex-1 rounded-none! border-0! bg-transparent! px-4! text-base! focus-visible:ring-0! max-md:flex-none placeholder:text-[color-mix(in_srgb,var(--foreground)_50%,transparent)]!',
    button:
      'h-12! rounded-full! px-6! font-(family-name:--font-heading)! text-sm! tracking-[0.01em]! uppercase! hover:opacity-85',
  },
  note: 'm-0 text-xs leading-normal text-[color-mix(in_srgb,var(--foreground)_50%,transparent)]',
  topics: 'm-0 flex min-w-0 flex-wrap gap-2 border-0 p-0',
  legend: 'mb-2! w-full p-0 text-sm leading-normal text-(--muted-foreground)',
  topic: 'relative',
  tick: 'peer absolute inset-0 m-0 cursor-pointer opacity-0',
  chip: 'inline-flex min-h-9 items-center rounded-full border border-solid border-(--border) px-3 text-sm leading-normal font-semibold transition-colors peer-checked:border-(--primary) peer-checked:bg-[color-mix(in_srgb,var(--primary)_14%,transparent)] peer-focus-visible:ring-2 peer-focus-visible:ring-(--ring)',
}
