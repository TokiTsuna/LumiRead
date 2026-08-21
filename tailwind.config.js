/** @type {import('tailwindcss').Config} */
export default {
  content: [
    "./index.html",
    "./src/**/*.{js,ts,jsx,tsx}",
  ],
  darkMode: 'class',
  theme: {
    extend: {
      colors: {
        theme: {
          paper: {
            bg: '#FDFBF7',
            surface: '#FFFFFF',
            text: '#1C1917',
            muted: '#78716C',
            border: '#E7E5E4',
            accent: '#D97706',
          },
          sepia: {
            bg: '#F4ECD8',
            surface: '#EAE0C8',
            text: '#3D3425',
            muted: '#7D705C',
            border: '#D8CEB6',
            accent: '#B45309',
          },
          dark: {
            bg: '#121214',
            surface: '#1A1A1E',
            text: '#E2E8F0',
            muted: '#94A3B8',
            border: '#2E2E36',
            accent: '#38BDF8',
          },
          forest: {
            bg: '#17221E',
            surface: '#1E2D28',
            text: '#E1EBE6',
            muted: '#8AA399',
            border: '#2D3F38',
            accent: '#34D399',
          },
          amber: {
            bg: '#1F1914',
            surface: '#29211B',
            text: '#F5EBE1',
            muted: '#A8998C',
            border: '#3D322A',
            accent: '#F59E0B',
          },
        }
      },
      fontFamily: {
        sans: ['Inter', 'system-ui', '-apple-system', 'BlinkMacSystemFont', 'Segoe UI', 'Roboto', 'sans-serif'],
        serif: ['"Source Serif 4"', '"Playfair Display"', 'Georgia', '"Songti SC"', '"SimSun"', 'serif'],
        mono: ['"JetBrains Mono"', 'Consolas', 'Monaco', 'Courier New', 'monospace'],
        kaiti: ['"KaiTi"', '"STKaiti"', '"Source Han Serif SC"', 'serif'],
      },
    },
  },
  plugins: [],
}
