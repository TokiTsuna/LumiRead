/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  darkMode: 'class',
  theme: {
    extend: {
      colors: {
        // B-13：Tailwind 3.4 不会为 currentColor 生成 /NN 透明度工具类。
        // 显式注册 current 颜色函数后，bg-current/10、border-current/15、
        // text-current/80、divide-current/10 等才会出现在构建产物中。
        current: ({ opacityValue }) =>
          opacityValue === undefined
            ? 'currentColor'
            : `color-mix(in srgb, currentColor calc(${opacityValue} * 100%), transparent)`,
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
            bg: '#FDFBF7',
            surface: '#F5F2EC',
            text: '#1C1917',
            muted: '#78716C',
            border: '#E7E5E4',
            accent: '#E11D48',
          },
          sepia: {
            bg: '#F4ECD8',
            surface: '#ECE2CC',
            text: '#3D3425',
            muted: '#857B72',
            border: '#D8CEB6',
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
        serif: ['"Chill Jinshu Song Pro"', '"Source Serif 4"', '"Songti SC"', 'Georgia', 'serif'],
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
      opacity: {
        // B-13：补 2/3/4 刻度，避免 bg-current/2、/3、/4 因不在刻度内而不生成。
        2: '0.02',
        3: '0.03',
        4: '0.04',
      },
    },
  },
  plugins: [],
};
