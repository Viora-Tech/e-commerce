// The review sheet's dialog (`@commerce/ui/shadcn/dialog`) on the server: closed, Base UI draws
// nothing until it opens, so neither does this. Its fields only ever sit inside it.
import type { ReactNode } from 'react'

type Props = { open?: boolean; children?: ReactNode }

export function Dialog({ open, children }: Props) {
  return open ? <>{children}</> : null
}
const Never = (): never => {
  throw new Error('drawn only inside an open dialog')
}
export const DialogContent = Never
export const DialogClose = Never
export const DialogDescription = Never
export const DialogTitle = Never
export const Input = Never
export const Textarea = Never
export const RadioGroup = Never
export const RadioGroupItem = Never
