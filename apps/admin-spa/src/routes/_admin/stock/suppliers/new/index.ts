import { createFileRoute } from '@tanstack/react-router'
import { createElement } from 'react'
import Pending from '@/app/(admin)/stock/suppliers/new/loading'
import SupplierForm from '@/components/suppliers/supplier-form'
import { supplierFormContent } from '@/data/purchasing'

export const Route = createFileRoute('/_admin/stock/suppliers/new/')({
  head: () => ({ meta: [{ title: supplierFormContent.newTitle }] }),
  pendingComponent: Pending,
  component: () => createElement(SupplierForm, { supplier: null }),
})
