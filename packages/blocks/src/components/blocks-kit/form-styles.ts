/**
 * Class strings of a kit form's soft look, kept whole for Tailwind (`*-styles.ts` is scanned). The
 * form carries `data-form-soft`; its fields, blocks of their own, read it with `in-data-form-soft`,
 * so a plain form's fields stay as they were.
 */
export const FORM_SOFT = {
  fields: 'grid grid-cols-1 gap-6 md:grid-cols-2 md:gap-x-4',
  gap: 'in-data-form-soft:gap-2!',
  whole: 'md:in-data-form-soft:col-span-2',
  half: '',
  label: 'in-data-form-soft:text-[0.8125rem]! in-data-form-soft:text-(--foreground)',
  mark: 'in-data-form-soft:text-(--primary)!',
  input:
    'in-data-form-soft:h-auto! in-data-form-soft:min-h-[3.125rem] in-data-form-soft:rounded-(--radius)! in-data-form-soft:border-[length:var(--border-width,0.0625rem)]! in-data-form-soft:border-solid! in-data-form-soft:border-[color-mix(in_srgb,var(--foreground)_12%,transparent)]! in-data-form-soft:bg-[color-mix(in_srgb,var(--background)_45%,var(--muted))]! in-data-form-soft:px-4! in-data-form-soft:py-3! in-data-form-soft:text-base! in-data-form-soft:focus:border-(--primary)!',
  box: 'in-data-form-soft:min-h-[10.625rem]',
  select: 'in-data-form-soft:appearance-auto!',
  button: 'mt-2! max-md:w-full',
  status:
    'in-data-form-soft:rounded-(--radius) in-data-form-soft:border-[length:var(--border-width,0.0625rem)] in-data-form-soft:border-solid in-data-form-soft:border-(--border) in-data-form-soft:px-4 in-data-form-soft:py-3 in-data-form-soft:text-base in-data-form-soft:text-(--foreground)',
}
