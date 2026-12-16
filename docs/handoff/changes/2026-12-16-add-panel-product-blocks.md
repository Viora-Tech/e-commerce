# 16 Dec: the Add panel lists the 12 product page blocks

The Waimers product page work added 12 kit blocks (`data/kit-added/product.ts`) that the editor's
Add panel did not list, so they fell under "More" without a description. They are now under "Build
your own", in the part "For the product page" (`customize-picker-groups.ts`,
`customize-add-section.ts`). `customize-picker-kit.test.ts` fails when a new kit block is left out.
