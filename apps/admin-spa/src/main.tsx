import { RouterProvider } from '@tanstack/react-router'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './fonts/fonts.css'
import './styles.css'
import { routes } from '@/lib/routes'
import { queryClient } from './lib/query-client'
import { bootShell } from './lib/shell-boot'
import { router } from './router'

// The sidebar's data before the first route loads (from the page, or the last visit).
bootShell(queryClient, () => {
  const asked = window.location.pathname + window.location.search + window.location.hash
  void router.navigate({
    href: routes.login(asked && asked !== '/' ? asked : undefined),
    replace: true,
  })
})

const root = document.getElementById('root')
if (root)
  createRoot(root).render(
    <StrictMode>
      <RouterProvider router={router} />
    </StrictMode>,
  )
