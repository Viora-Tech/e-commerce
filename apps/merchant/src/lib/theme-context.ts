import { createContext } from 'react'
import { buildPalette, type Palette, type Scheme } from './palette'

export type AppTheme = { scheme: Scheme; colors: Palette }

export const ThemeContext = createContext<AppTheme>({
  scheme: 'light',
  colors: buildPalette(null, 'light'),
})
