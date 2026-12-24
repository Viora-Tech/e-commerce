import { RouterProvider } from '@tanstack/react-router'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './fonts/fonts.css'
import './styles.css'
import { addTranslations } from '@/lib/copy'
import { spaHi } from './data/hi/spa'
import { router } from './router'

// The SPA's own words in Hindi, beside the admin's overlays (small: always loaded).
addTranslations([spaHi])

const root = document.getElementById('root')
if (root)
  createRoot(root).render(
    <StrictMode>
      <RouterProvider router={router} />
    </StrictMode>,
  )
