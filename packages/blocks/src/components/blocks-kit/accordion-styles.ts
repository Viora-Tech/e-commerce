/** Class strings of the kit's Accordion looks, kept whole for Tailwind (`*-styles.ts` is scanned). */
export const ACCORDION = {
  /**
   * 01, 02 … in front of each row, in the accent colour while it is open, and the answer starting
   * under the question. The round button is the item's own (`round`), shown by `--acc-round`.
   */
  numbered: [
    'flex flex-col border-0 border-t-[length:var(--border-width,0.0625rem)] border-solid border-(--border) [counter-reset:acc]',
    '[&>*]:border-0 [&>*]:border-b-[length:var(--border-width,0.0625rem)] [&>*]:border-solid [&>*]:border-(--border) [&>*]:[counter-increment:acc] [&>*]:[--acc-plus:none] [&>*]:[--acc-round:block]',
    '[&_summary]:min-h-15 [&_summary]:justify-start! [&_summary]:text-base [&_summary]:leading-[1.2] [&_summary]:font-medium [&_summary]:before:w-7 [&_summary]:before:shrink-0 [&_summary]:before:text-xs [&_summary]:before:font-semibold [&_summary]:before:tracking-[0.06em] [&_summary]:before:text-(--muted-foreground) [&_summary]:before:content-[counter(acc,decimal-leading-zero)]',
    '[&>[open]>summary]:before:text-(--primary)',
    '[&_summary~*]:px-11 [&_summary~*]:pb-6',
  ].join(' '),
  /** A round button with a plus that turns into a minus. */
  round:
    "relative ms-auto! size-7 shrink-0 rounded-full border-[length:var(--border-width,0.0625rem)] border-solid border-(--border) text-(--muted-foreground) [display:var(--acc-round,none)] group-open/acc:border-(--primary) group-open/acc:bg-(--primary) group-open/acc:text-(--background) before:absolute before:top-1/2 before:left-1/2 before:h-0.5 before:w-3 before:-translate-1/2 before:rounded-full before:bg-current before:content-[''] after:absolute after:top-1/2 after:left-1/2 after:h-3 after:w-0.5 after:-translate-1/2 after:rounded-full after:bg-current after:content-[''] group-open/acc:after:scale-y-0 motion-safe:transition-colors motion-safe:after:transition-transform motion-safe:after:duration-300",
}
