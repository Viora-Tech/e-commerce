import { CART_MOTION_SCRIPT } from '@/lib/cart-motion'

type CartMotionScriptProps = {
  /** The request's script CSP nonce (`proxy.ts`). */
  nonce: string | undefined
}

/**
 * The add-to-cart animation (`lib/cart-motion.ts`) on our own themes' pages; an imported theme's
 * pages get it inside the shim, the cart frame in its own layout.
 */
export default function CartMotionScript({ nonce }: CartMotionScriptProps) {
  // Render logic
  // biome-ignore lint/security/noDangerouslySetInnerHtml: a fixed script, no input
  return <script nonce={nonce} dangerouslySetInnerHTML={{ __html: CART_MOTION_SCRIPT }} />
}
