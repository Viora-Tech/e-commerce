import '@fontsource-variable/plus-jakarta-sans/wght.css'
import '@fontsource-variable/geist-mono/wght.css'
import './styles/app.css'
import { QueryClientProvider } from '@tanstack/solid-query'
import { RouterProvider } from '@tanstack/solid-router'
import { render } from 'solid-js/web'
import { copyReady } from '~/lib/copy'
import { queryClient } from '~/lib/query'
import { router } from '~/router'

const root = document.getElementById('root')
if (!root) throw new Error('No #root element')

// Hindi members wait for the overlays' chunk first, so nothing paints in English (as LocaleProvider).
copyReady().then(() =>
  render(
    () => (
      <QueryClientProvider client={queryClient}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    ),
    root,
  ),
)
