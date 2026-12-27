import { inSettings } from '@spa/shell/in-settings'
import { createFileRoute } from '@tanstack/react-router'
import { createElement } from 'react'
import Pending from '@/app/(admin)/settings/staff/roles/loading'
import RoleEditor from '@/components/staff/role-editor'
import { staffContent } from '@/data/staff'

export const Route = createFileRoute('/_admin/settings/staff/roles/new/')({
  head: () => ({ meta: [{ title: staffContent.roleForm.createTitle }] }),
  pendingComponent: inSettings(Pending),
  component: inSettings(() => createElement(RoleEditor, { initial: null })),
})
