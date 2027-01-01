import Image from '@/components/layout/app-image'

type CountryFlagProps = {
  /** ISO 3166-1 alpha-2 code, upper case (`AE`). */
  code: string
}

/**
 * A country's flag, as Shopify's Markets show beside each country: a small file per country in
 * `public/flags` (the storefront's checkout set), so only the flags on screen load.
 */
export default function CountryFlag({ code }: CountryFlagProps) {
  return (
    <Image
      src={`/flags/${code}.svg`}
      alt=""
      width={20}
      height={14}
      unoptimized
      className="block h-3.5 w-5 shrink-0 rounded-[0.125rem] object-cover shadow-[0_0_0_0.0625rem_var(--color-border)]"
    />
  )
}
