import { createFileRoute } from '@tanstack/react-router'
import Pending from '@/app/(admin)/online-store/themes/import/loading'
import ImportThemeScreen from '@/components/themes/import-theme-screen'
import { themeImportContent } from '@/data/theme-import'

export const Route = createFileRoute('/_admin/online-store/themes/import/')({
  head: () => ({ meta: [{ title: themeImportContent.screen.title }] }),
  pendingComponent: Pending,
  component: ImportThemeScreen,
})
