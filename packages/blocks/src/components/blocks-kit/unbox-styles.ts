/**
 * The Unboxing's classes, whole so Tailwind finds them. The box is drawn with gradients out of
 * the section's own colours: light from the top left on the outside, the brand colour inside.
 * Everything under `group-data-play` is the pinned film; without it the box is not drawn and the
 * blocks stand as they are. The moving parts get their place from `unbox-play.ts`.
 */

export const UNBOX = {
  /** The film is `--pin` screens longer than the window. */
  host: 'group/unbox relative w-full data-play:h-[calc(100svh*(1+var(--pin)))]',
  /** Only up and down is cut off: the box falls out of the frame, products may lean past it. */
  stage:
    'group-data-play/unbox:sticky group-data-play/unbox:top-0 group-data-play/unbox:flex group-data-play/unbox:h-svh group-data-play/unbox:items-center group-data-play/unbox:overflow-y-clip',
  content:
    'flex w-full flex-col gap-8 py-16 group-data-play/unbox:h-full group-data-play/unbox:items-center group-data-play/unbox:justify-center group-data-play/unbox:gap-6 group-data-play/unbox:py-8 group-data-play/unbox:text-center',
  /** In the film the box's own wrapper takes the room that is left. */
  grow: 'group-data-play/unbox:[&>:has([data-unbox=scene])]:min-h-0 group-data-play/unbox:[&>:has([data-unbox=scene])]:w-full group-data-play/unbox:[&>:has([data-unbox=scene])]:max-h-[calc(20rem+var(--box-h))] group-data-play/unbox:[&>:has([data-unbox=scene])]:flex-1',
}

export const UNBOX_SCENE =
  'relative w-full group-data-play/unbox:h-full group-data-play/unbox:max-h-[calc(20rem+var(--box-h))] group-data-play/unbox:min-h-0 group-data-play/unbox:flex-1 group-data-play/unbox:[perspective:93.75rem] [--box-0:color-mix(in_srgb,var(--border)_26%,var(--background))] [--box-1:color-mix(in_srgb,var(--border)_62%,var(--background))] [--box-2:var(--border)] [--box-3:color-mix(in_srgb,var(--border)_86%,var(--foreground))] [--box-4:color-mix(in_srgb,var(--border)_68%,var(--foreground))] [--box-deep:color-mix(in_srgb,var(--primary)_58%,#140d1c)] [--box-in:color-mix(in_srgb,var(--primary)_88%,#140d1c)] [--box-lit:color-mix(in_srgb,var(--primary)_72%,#ffffff)]'

/** The box in greys of its own, light on a light page and a little deeper on a dark one. */
export const UNBOX_GREY =
  '[&]:[--box-0:#ececf1] [&]:[--box-1:#e0e0e7] [&]:[--box-2:#d6d6df] [&]:[--box-3:#c6c6d1] [&]:[--box-4:#b8b8c5] [[data-theme=dark]_&]:[--box-0:#dcdce3] [[data-theme=dark]_&]:[--box-1:#cfcfd8] [[data-theme=dark]_&]:[--box-2:#c2c2cd] [[data-theme=dark]_&]:[--box-3:#aeaebb] [[data-theme=dark]_&]:[--box-4:#9e9eac]'

/** The products in the film: one even row near the top, each free to move. */
export const UNBOX_ROW = [
  'group-data-play/unbox:absolute group-data-play/unbox:inset-x-0 group-data-play/unbox:top-[6%] group-data-play/unbox:z-[2]',
  'group-data-play/unbox:[&_[data-slot=product-row]]:snap-none group-data-play/unbox:[&_[data-slot=product-row]]:justify-center group-data-play/unbox:[&_[data-slot=product-row]]:gap-[clamp(0.75rem,2vw,1.5rem)] group-data-play/unbox:[&_[data-slot=product-row]]:overflow-visible group-data-play/unbox:[&_[data-slot=product-row]]:pb-0!',
  'group-data-play/unbox:[&_[data-slot=product-row]>*]:relative group-data-play/unbox:[&_[data-slot=product-row]>*]:max-w-[12.5rem] group-data-play/unbox:[&_[data-slot=product-row]>*]:min-w-0 group-data-play/unbox:[&_[data-slot=product-row]>*]:flex-[1_1_0] group-data-play/unbox:[&_[data-slot=product-row]>*]:text-left',
  'group-data-play/unbox:[&_[data-card-media]]:shadow-[0_0.5rem_1.25rem_-0.875rem_rgba(31,31,33,0.4)]',
].join(' ')

const PIECE = 'absolute block'

export const BOX = {
  box: 'pointer-events-none absolute bottom-0 left-1/2 hidden h-(--box-h) w-[clamp(16.25rem,24vw,21.25rem)] [transform-style:preserve-3d] group-data-play/unbox:block',
  back: 'z-[1]',
  front: 'z-[3]',
  ground: `${PIECE} inset-x-[-10%] bottom-[-1rem] h-[2.875rem] bg-[radial-gradient(52%_50%_at_50%_50%,rgba(31,31,33,0.34),rgba(31,31,33,0.14)_55%,rgba(31,31,33,0)_76%)]`,
  shell: `${PIECE} inset-0 rounded-(--radius) bg-[linear-gradient(90deg,rgba(255,255,255,0.75),rgba(255,255,255,0)_22%),linear-gradient(90deg,rgba(31,31,33,0)_68%,rgba(31,31,33,0.09)),linear-gradient(158deg,var(--box-0)_0%,var(--box-1)_46%,var(--box-3)_100%)] shadow-[inset_0_0_0_0.0625rem_var(--box-3),inset_0_0.0625rem_0_rgba(255,255,255,0.9),0_1.375rem_2.5rem_-1.625rem_rgba(31,31,33,0.35)]`,
  inside: `${PIECE} inset-x-[0.6875rem] top-[0.5625rem] bottom-0 rounded-t-[0.1875rem] bg-[radial-gradient(120%_78%_at_50%_116%,var(--box-lit)_0%,rgba(255,255,255,0)_58%),linear-gradient(180deg,var(--box-deep)_0%,var(--box-in)_60%,var(--box-lit)_100%)] shadow-[inset_0_1rem_1.25rem_-0.625rem_rgba(0,0,0,0.62),inset_0.8125rem_0_1.125rem_-0.875rem_rgba(0,0,0,0.7),inset_-0.8125rem_0_1.125rem_-0.875rem_rgba(0,0,0,0.55)]`,
  lid: `${PIECE} inset-x-0 top-0 h-[36%] origin-top [transform-style:preserve-3d]`,
  lidFace: `${PIECE} inset-0 rounded-t-(--radius) border-[0.0625rem] border-(--box-3) border-b-transparent bg-[linear-gradient(90deg,rgba(255,255,255,0.8),rgba(255,255,255,0)_20%),linear-gradient(90deg,rgba(31,31,33,0)_66%,rgba(31,31,33,0.08)),linear-gradient(152deg,var(--box-0)_0%,var(--box-1)_58%,var(--box-3)_100%)] shadow-[inset_0_0.0625rem_0_rgba(255,255,255,0.95),0_0.125rem_0.1875rem_-0.0625rem_rgba(31,31,33,0.18)] [backface-visibility:hidden]`,
  lidLining: `${PIECE} inset-0 rounded-t-(--radius) border-[0.0625rem] border-(--box-deep) border-b-transparent bg-[radial-gradient(90%_70%_at_50%_100%,var(--box-lit)_0%,rgba(255,255,255,0)_62%),linear-gradient(180deg,var(--box-deep)_0%,var(--box-in)_78%)] shadow-[inset_0_0.625rem_0.875rem_-0.5rem_rgba(0,0,0,0.55)] [backface-visibility:hidden] [transform:rotateX(180deg)]`,
  shadow: `${PIECE} inset-x-[0.125rem] bottom-[64%] h-[2.125rem] bg-[linear-gradient(to_top,rgba(31,31,33,0.34),rgba(31,31,33,0.12)_45%,rgba(31,31,33,0)_100%)]`,
  spill: `${PIECE} inset-x-[-6%] bottom-[62%] h-24 bg-[radial-gradient(64%_100%_at_50%_100%,color-mix(in_srgb,var(--primary)_34%,transparent)_0%,color-mix(in_srgb,var(--primary)_14%,transparent)_40%,rgba(255,255,255,0)_74%)]`,
  wall: `${PIECE} inset-x-0 bottom-0 h-[64%] rounded-b-(--radius) bg-[linear-gradient(90deg,rgba(255,255,255,0.7),rgba(255,255,255,0)_18%),linear-gradient(90deg,rgba(31,31,33,0)_62%,rgba(31,31,33,0.1)),linear-gradient(160deg,var(--box-1)_0%,var(--box-2)_52%,var(--box-4)_100%)] shadow-[inset_0_0_0_0.0625rem_var(--box-3)]`,
  lip: `${PIECE} inset-x-[-0.0625rem] top-0 h-[0.4375rem] rounded-t-[0.125rem] bg-[linear-gradient(180deg,var(--box-0)_0%,var(--box-2)_55%,var(--box-4)_100%)] shadow-[inset_0_0.0625rem_0_rgba(255,255,255,0.95),0_0.125rem_0.25rem_-0.0625rem_rgba(31,31,33,0.4)]`,
  mark: `${PIECE} bottom-[16%] left-1/2 w-[clamp(11.875rem,64%,25rem)] -translate-x-1/2 [&_img]:h-auto! [&_img]:w-full! [&_img]:opacity-[0.92] [&_img]:mix-blend-multiply [&_img]:[filter:saturate(1.05)_drop-shadow(0_0.0625rem_0_rgba(255,255,255,0.6))]`,
  tag: 'absolute bottom-[calc(var(--box-h)*0.5)] left-1/2 z-[5] m-0! hidden -translate-x-1/2 -rotate-4 rounded-full bg-(--primary) px-4! py-2! font-(family-name:--font-heading) text-xs! font-bold tracking-[0.08em] whitespace-nowrap text-(--background) uppercase shadow-[0_0.375rem_1.125rem_color-mix(in_srgb,var(--primary)_32%,transparent)] group-data-play/unbox:block',
}

const SATIN = `${PIECE} bg-[linear-gradient(100deg,color-mix(in_srgb,var(--primary)_78%,#000)_0%,var(--primary)_42%,color-mix(in_srgb,var(--primary)_62%,#fff)_58%,var(--primary)_78%)]`

/** The ribbon's parts in paint order: what each does as it comes undone, and its classes. */
export const RIBBON: readonly { moves: string; className: string }[] = [
  { moves: 'ribbon down', className: `${SATIN} inset-y-0 left-1/2 ml-[-6.5%]! w-[13%]` },
  { moves: 'ribbon left', className: `${SATIN} top-[30%] left-0 h-[11%] w-1/2` },
  { moves: 'ribbon right', className: `${SATIN} top-[30%] right-0 h-[11%] w-1/2` },
  {
    moves: 'ribbon tailLeft',
    className: `${SATIN} top-[33%] left-[40%] h-1/5 w-[9%] origin-top rounded-b-[40%]`,
  },
  {
    moves: 'ribbon tailRight',
    className: `${SATIN} top-[33%] right-[40%] h-1/5 w-[9%] origin-top rounded-b-[40%]`,
  },
  {
    moves: 'ribbon loopLeft',
    className: `${SATIN} top-1/5 left-[22%] h-[22%] w-[24%] origin-right rounded-[50%_50%_45%_45%]`,
  },
  {
    moves: 'ribbon loopRight',
    className: `${SATIN} top-1/5 right-[22%] h-[22%] w-[24%] origin-left rounded-[50%_50%_45%_45%]`,
  },
  {
    moves: 'knot',
    className: `${SATIN} top-[28%] left-1/2 ml-[-6.5%]! h-[10%] w-[13%] rounded-[calc(var(--radius)/2)] shadow-[0_0.0625rem_0.1875rem_rgba(0,0,0,0.25)]`,
  },
]
