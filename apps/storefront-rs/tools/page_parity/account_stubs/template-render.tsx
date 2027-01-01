// `renderTemplate` with the default `account` template: its lone `MainAccount`, no frame.
import type { ReactNode } from 'react'
export async function renderTemplate(
  _storeId: string,
  _key: string,
  options: { renderers: { MainAccount: () => ReactNode } },
) {
  return options.renderers.MainAccount()
}
