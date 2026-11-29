import type { DrawerTheme } from '@commerce/blocks/cart-upsell'

type PreviewPageProps = {
  theme: DrawerTheme | null
  phone: boolean
}

/**
 * A sketch of a store page behind the preview drawer (header, a banner, a row of products) in the
 * theme's colours, so the drawer is seen over a page like on the store, not over a black void.
 */
export default function PreviewPage({ theme, phone }: PreviewPageProps) {
  // Render logic
  const ink = theme?.text ?? '#16181d'
  const line = theme?.line ?? '#e7e8eb'
  const block = { background: `color-mix(in srgb, ${ink} 7%, transparent)` }
  return (
    <div aria-hidden="true" className="absolute inset-0 flex flex-col gap-5">
      <div
        className="flex items-center justify-between px-6 py-4"
        style={{ borderBottom: `0.0625rem solid ${line}` }}
      >
        <span className="h-3 w-20 rounded-full" style={{ background: ink, opacity: 0.8 }} />
        {phone ? null : (
          <span className="flex gap-4">
            {[0, 1, 2, 3].map((i) => (
              <span key={i} className="h-2 w-12 rounded-full" style={block} />
            ))}
          </span>
        )}
        <span className="size-4 rounded-full" style={block} />
      </div>
      <div className="mx-6 h-40 rounded-lg" style={block} />
      <div className={`mx-6 grid gap-4 ${phone ? 'grid-cols-2' : 'grid-cols-4'}`}>
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="flex flex-col gap-2">
            <span className="aspect-square rounded-md" style={block} />
            <span className="h-2 w-3/4 rounded-full" style={block} />
            <span className="h-2 w-1/3 rounded-full" style={block} />
          </div>
        ))}
      </div>
    </div>
  )
}
