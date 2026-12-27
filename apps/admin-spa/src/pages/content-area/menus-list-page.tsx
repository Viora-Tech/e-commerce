import { menusQuery } from '@spa/lib/content-queries'
import { useSuspenseQuery } from '@tanstack/react-query'
import NavigationList from '@/components/navigation/navigation-list'

/** Menus: the Next page's NavigationList, unchanged. */
export default function MenusListPage() {
  // Hooks
  const { data } = useSuspenseQuery(menusQuery())

  // Render logic
  return (
    <NavigationList
      initialMenus={data.menus}
      initialSettings={data.settings}
      themePlacements={data.themePlacements}
    />
  )
}
