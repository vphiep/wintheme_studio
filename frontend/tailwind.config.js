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
      },
      fontFamily: {
        sans: ['"Be Vietnam Pro"', '"Segoe UI Variable Text"', '"Segoe UI"', 'system-ui', 'sans-serif'],
        mono: ['"Cascadia Code"', '"JetBrains Mono"', 'Consolas', 'monospace'],
      },
    },
  },
  plugins: [],
};
