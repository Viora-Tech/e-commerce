// Tokens from Figma "Mobile app · Merchant", premium set P1–P20. Sizes in rem (16 dp each,
// see inlineRem in metro.config.js).
/** @type {import('tailwindcss').Config} */
module.exports = {
  content: ['./src/**/*.{ts,tsx}'],
  presets: [require('nativewind/preset')],
  theme: {
    extend: {
      colors: {
        canvas: '#f2f2ef',
        ink: '#111111',
        muted: '#6b6b6b',
        faint: '#a3a3a3',
        tray: 'rgba(0,0,0,0.04)',
        line: 'rgba(0,0,0,0.05)',
        chip: 'rgba(0,0,0,0.05)',
        ok: '#15803d',
        bad: '#b91c1c',
        dot: { ok: '#22c55e', warn: '#f59e0b', idle: '#a3a3a3', bad: '#ef4444' },
        night: { DEFAULT: '#111111', muted: '#9ca3af', sub: '#a3a3a3', bar: 'rgba(20,20,20,0.92)' },
      },
      fontFamily: {
        body: ['Geist_400Regular'],
        'body-medium': ['Geist_500Medium'],
        'body-semibold': ['Geist_600SemiBold'],
        'body-bold': ['Geist_700Bold'],
      },
      fontSize: {
        micro: '0.5625rem',
        eyebrow: '0.625rem',
        tiny: '0.6875rem',
        small: '0.75rem',
        note: '0.8125rem',
        body: '0.875rem',
        row: '0.9375rem',
        lead: '1rem',
        count: '1.0625rem',
        stat: '1.125rem',
        heading: '1.25rem',
        title: '2rem',
        hero: '2.75rem',
      },
      letterSpacing: {
        eyebrow: '0.1rem',
        title: '-0.06rem',
        hero: '-0.11rem',
      },
      borderRadius: {
        tray: '1.875rem',
        card: '1.5625rem',
        night: '1.75rem',
        tile: '1rem',
        icon: '0.875rem',
      },
    },
  },
  plugins: [],
}
