'use client'

import { Button } from '@commerce/ui/shadcn/button'

type CourierRechargeButtonProps = {
  /** The courier's panel, where its wallet is recharged. */
  url: string
  label: string
}

/** A courier app bar's one action (Delhivery, Figma 928:11256): Recharge wallet on its panel. */
export default function CourierRechargeButton({ url, label }: CourierRechargeButtonProps) {
  return (
    <Button
      variant="outline"
      nativeButton={false}
      render={<a href={url} target="_blank" rel="noreferrer" />}
    >
      {label}
    </Button>
  )
}
