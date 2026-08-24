/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  darkMode: 'class',
  theme: {
    extend: {
      colors: {
        swiss: {
          red: '#E11D48', // Iconic Swiss International Red / Crimson
          darkred: '#9F1239',
          black: '#09090B', // Matte Studio Black
          surface: '#18181B',
          gray: {
            50: '#FAFAFA',
            100: '#F4F4F5',
            200: '#E4E4E7',
            300: '#D4D4D8',
            400: '#A1A1AA',
            500: '#71717A',
            600: '#52525B',
            700: '#3F3F46',
            800: '#27272A',
            900: '#18181B',
            950: '#09090B',
          },
        },
        theme: {
          paper: {
            bg: '#FFFFFF',
            surface: '#F4F4F5',
            text: '#09090B',
            muted: '#71717A',
            border: '#E4E4E7',
            accent: '#E11D48',
          },
          sepia: {
            bg: '#F9F6F0',
            surface: '#EFE9DE',
            text: '#262320',
            muted: '#857B72',
            border: '#E0D6C8',
            accent: '#B45309',
          },
          dark: {
            bg: '#09090B',
            surface: '#141416',
            text: '#FAFAFA',
            muted: '#A1A1AA',
            border: '#27272A',
            accent: '#F43F5E',
          },
          forest: {
            bg: '#0B1310',
            surface: '#131F1A',
            text: '#ECFDF5',
            muted: '#6EE7B7',
            border: '#1F352C',
            accent: '#10B981',
          },
          amber: {
            bg: '#14100D',
            surface: '#201A15',
            text: '#FEF3C7',
            muted: '#D97706',
            border: '#3D3126',
            accent: '#F59E0B',
          },
        },
      },
      fontFamily: {
        sans: [
          'Inter',
          '-apple-system',
          'BlinkMacSystemFont',
          '"Segoe UI"',
          'Roboto',
          'sans-serif',
        ],
        serif: ['"Source Serif 4"', '"Playfair Display"', 'Georgia', '"Songti SC"', 'serif'],
        mono: ['"JetBrains Mono"', 'Consolas', 'Monaco', 'monospace'],
        kaiti: ['"KaiTi"', '"STKaiti"', '"Source Han Serif SC"', 'serif'],
      },
      letterSpacing: {
        tighter: '-0.04em',
        tight: '-0.02em',
        widest: '0.15em',
        ultra: '0.25em',
      },
      borderWidth: {
        hairline: '0.5px',
      },
    },
  },
  plugins: [],
};
