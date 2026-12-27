import { shellQuery } from '@spa/lib/shell-queries'
import { useSuspenseQuery } from '@tanstack/react-query'
import SelectStore from '@/app/(admin)/select-store/select-store'

/** The store picker: the Next page's SelectStore, with the stores the shell read. */
export default function SelectStorePage() {
  // Hooks
  const { data } = useSuspenseQuery(shellQuery())

  // Render logic
  return <SelectStore stores={data.stores} />
}
