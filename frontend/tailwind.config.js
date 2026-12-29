/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      colors: {
        obsidian: {
          950: '#070A10',
          900: '#0B101B',
          850: '#101724',
          800: '#161F30',
        },
        cyanaccent: {
          400: '#22D3EE',
          500: '#00E5FF',
          600: '#0891B2',
        },
        fg: {
          primary: 'var(--foreground-primary)',
          secondary: 'var(--foreground-secondary)',
          tertiary: 'var(--foreground-tertiary)',
          interactive: 'var(--foreground-interactive)',
          'interactive-hover': 'var(--foreground-interactive-hover)',
          'interactive-active': 'var(--foreground-interactive-active)',
          muted: 'var(--foreground-muted)',
          placeholder: 'var(--foreground-placeholder)',
          disabled: 'var(--foreground-disabled)',
          success: 'var(--foreground-success)',
          warning: 'var(--foreground-warning)',
          danger: 'var(--foreground-danger)',
          info: 'var(--foreground-info)',
          icon: 'var(--foreground-icon)',
          'icon-muted': 'var(--foreground-icon-muted)',
        },
        // Text of the fullscreen player: white unless the user picked a colour of their own.
        ink: 'rgb(var(--fs-ink, 255 255 255) / <alpha-value>)',
        glass: {
          'fg-primary': 'var(--glass-foreground-primary)',
          'fg-secondary': 'var(--glass-foreground-secondary)',
          'fg-tertiary': 'var(--glass-foreground-tertiary)',
          'fg-muted': 'var(--glass-foreground-muted)',
          subtle: 'var(--glass-surface-subtle)',
          hover: 'var(--glass-surface-hover)',
          active: 'var(--glass-surface-active)',
          border: 'var(--glass-border-subtle)',
          'border-strong': 'var(--glass-border-strong)',
          track: 'var(--glass-track-bg)',
        },
      },
      fontFamily: {
        sans: ['"Be Vietnam Pro"', '"Segoe UI Variable Text"', '"Segoe UI"', 'system-ui', 'sans-serif'],
        mono: ['"Cascadia Code"', '"JetBrains Mono"', 'Consolas', 'monospace'],
      },
    },
  },
  plugins: [],
};
