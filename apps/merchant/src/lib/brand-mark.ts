/**
 * The Koomerce "K" mark: the path of `KOOMERCE_MARK_PATH` in packages/ui/src/brand, whose React
 * DOM component the phone cannot load. Never redraw it; test/brand-mark.test.ts fails when the
 * two differ.
 */
export const BRAND_MARK_PATH =
  'M462 62V218A156 156 0 0 0 306 374V630L582 355H797L486 670L843 1030H630L376 780L60 1055V840C120 795 150 760 150 700V374A312 312 0 0 1 462 62Z'

/** The box the mark is drawn in (viewBox "40 40 830 1036"). */
export const BRAND_MARK_BOX = { x: 40, y: 40, width: 830, height: 1036 }

/**
 * The logo's own colours and the black it sits on at Log in. They stay the same in light, dark
 * and every accent, so they are not part of the palette.
 */
export const BRAND = { ink: '#151515', paper: '#fafafa', stage: '#0e0e0e', quiet: '#a3a3a3' }
