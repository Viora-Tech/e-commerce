'use client'

import { cn } from '@commerce/ui/lib/utils'
import type { ComponentProps } from 'react'
import SharedChoiceSelect from '@/components/apps/shared/choice-select'

type ChoiceSelectProps<V extends string> = Omit<
  ComponentProps<typeof SharedChoiceSelect<V>>,
  'size'
>

/** The Affiliates screens' select: the apps' shared select at the full width of its field. */
export default function ChoiceSelect<V extends string>({
  className,
  ...props
}: ChoiceSelectProps<V>) {
  // Render logic
  return <SharedChoiceSelect {...props} className={cn('w-full', className)} />
}
