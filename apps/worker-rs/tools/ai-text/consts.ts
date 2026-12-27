/**
 * Prints the constant prompt parts the cart-suggestions estimate counts (the rules for both
 * "leave out what is in the box" settings and the answer's JSON schema), so the Rust copy in
 * src/jobs/cart_suggestions/consts.rs can be checked against them:
 *   bun apps/worker-rs/tools/ai-text/consts.ts
 */
import { z } from 'zod'
import {
  CartSuggestionsSchema,
  cartSuggestionsInstructions,
} from '../../../../packages/ai/src/cart-suggestions.ts'

console.log(
  JSON.stringify({
    on: cartSuggestionsInstructions({ leaveOutInBox: true }),
    off: cartSuggestionsInstructions({ leaveOutInBox: false }),
    shape: JSON.stringify(z.toJSONSchema(CartSuggestionsSchema)),
  }),
)
