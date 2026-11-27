import type { Config } from 'tailwindcss'

const config: Config = {
  darkMode: ['class'],
  content: [
    './src/pages/**/*.{ts,tsx}',
    './src/components/**/*.{ts,tsx}',
    './src/app/**/*.{ts,tsx}',
    './src/lib/shopBadges.ts',
  ],
  theme: {
    extend: {
      colors: {
        // ── Brand ────────────────────────────────────────────────────────────
        // Teal from the chain in the RupChain mark, darkened so white text on it
        // clears WCAG AA (5.8:1). `brand` is the logo's own teal and navy, for
        // use on the navy hero only — never as small text on light surfaces.
        primary: {
          DEFAULT: '#0b7171',
          hover:   '#095b5c',
          light:   '#e9f6f5',
          muted:   '#c8ebe8',
        },
        brand: {
          teal: '#22c1c3',
          navy: '#0c1a29',
          ink:  '#08121d',
        },

        // ── Semantic status ───────────────────────────────────────────────────
        success: {
          DEFAULT: '#10b981',
          hover:   '#059669',
          light:   '#ecfdf5',
          muted:   '#d1fae5',
        },
        warning: {
          DEFAULT: '#d97706',
          hover:   '#b45309',
          light:   '#fffbeb',
          muted:   '#fef3c7',
        },
        danger: {
          DEFAULT: '#ef4444',
          hover:   '#dc2626',
          light:   '#fef2f2',
          muted:   '#fee2e2',
        },
        info: {
          DEFAULT: '#3b82f6',
          hover:   '#2563eb',
          light:   '#eff6ff',
          muted:   '#dbeafe',
        },
        gold: {
          DEFAULT: '#f59e0b',
          light:   '#fef3c7',
        },

        // ── Surface / background hierarchy ───────────────────────────────────
        // Defined as CSS variables so dark mode tokens update automatically.
        // RGB channel format (no rgb() wrapper) enables Tailwind opacity modifiers:
        //   bg-surface/50, bg-surface-alt/60, etc.
        canvas:        'rgb(var(--color-canvas) / <alpha-value>)',
        surface:       'rgb(var(--color-surface) / <alpha-value>)',
        'surface-alt': 'rgb(var(--color-surface-alt) / <alpha-value>)',

        // ── Border hierarchy ─────────────────────────────────────────────────
        'border-subtle': 'rgb(var(--color-border-subtle) / <alpha-value>)',
        border:          'rgb(var(--color-border) / <alpha-value>)',
        'border-strong': 'rgb(var(--color-border-strong) / <alpha-value>)',

        // ── Text hierarchy ────────────────────────────────────────────────────
        'text-primary':   'rgb(var(--color-text-primary) / <alpha-value>)',
        'text-secondary': 'rgb(var(--color-text-secondary) / <alpha-value>)',
        'text-muted':     'rgb(var(--color-text-muted) / <alpha-value>)',
        'text-disabled':  'rgb(var(--color-text-disabled) / <alpha-value>)',
      },

      // ── Shadows ──────────────────────────────────────────────────────────────
      // card      → default resting card
      // card-md   → hovered / focused card
      // card-lg   → modals, dropdowns, popovers
      boxShadow: {
        // Neutral shadows tinted toward the brand navy, kept small and soft.
        card:    '0 1px 2px 0 rgb(12 26 41 / 0.06), 0 1px 3px 0 rgb(12 26 41 / 0.04)',
        'card-md':'0 2px 4px -1px rgb(12 26 41 / 0.08), 0 4px 12px -2px rgb(12 26 41 / 0.08)',
        'card-lg':'0 8px 24px -6px rgb(12 26 41 / 0.14), 0 2px 6px -2px rgb(12 26 41 / 0.06)',
        focus:   '0 0 0 3px rgb(11 113 113 / 0.22)',
      },

      fontFamily: {
        // IBM Plex Sans, self-hosted by next/font (see app/layout.tsx), with the
        // system stack as the fallback while it loads.
        sans: [
          'var(--font-sans)',
          '-apple-system',
          'BlinkMacSystemFont',
          '"Segoe UI"',
          'Roboto',
          'sans-serif',
        ],
      },

      fontSize: {
        input: ['16px', { lineHeight: '1.5' }],
      },

      screens: {
        xs: '375px',
        sm: '640px',
        md: '768px',
        lg: '1024px',
        xl: '1280px',
      },

      minHeight: {
        screen: '100dvh',
      },

      borderRadius: {
        lg: 'var(--radius)',
        md: 'calc(var(--radius) - 2px)',
        sm: 'calc(var(--radius) - 4px)',
      },

      transitionTimingFunction: {
        // The one easing curve used for UI motion.
        out: 'cubic-bezier(0.22, 1, 0.36, 1)',
      },

      animation: {
        'rise-in':        'riseIn 480ms cubic-bezier(0.22, 1, 0.36, 1) both',
        'fade-in':        'fadeIn 150ms ease-out',
        'slide-up':       'slideUp 200ms ease-out',
        'pulse-subtle':   'pulseSubtle 2s ease-in-out infinite',
        'accordion-down': 'accordion-down 0.2s ease-out',
        'accordion-up':   'accordion-up 0.2s ease-out',
      },

      keyframes: {
        riseIn: {
          '0%':   { transform: 'translateY(12px)', opacity: '0' },
          '100%': { transform: 'translateY(0)',    opacity: '1' },
        },
        fadeIn: {
          '0%':   { opacity: '0' },
          '100%': { opacity: '1' },
        },
        slideUp: {
          '0%':   { transform: 'translateY(8px)', opacity: '0' },
          '100%': { transform: 'translateY(0)',   opacity: '1' },
        },
        pulseSubtle: {
          '0%, 100%': { opacity: '1'   },
          '50%':      { opacity: '0.7' },
        },
        'accordion-down': {
          from: { height: '0' },
          to:   { height: 'var(--radix-accordion-content-height)' },
        },
        'accordion-up': {
          from: { height: 'var(--radix-accordion-content-height)' },
          to:   { height: '0' },
        },
      },
    },
  },
  plugins: [require('tailwindcss-animate')],
}

export default config
