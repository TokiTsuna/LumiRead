function themeColor(variable) {
  return ({ opacityValue }) =>
    opacityValue === undefined
      ? `var(${variable})`
      : `color-mix(in srgb, var(${variable}) calc(${opacityValue} * 100%), transparent)`;
}

/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  darkMode: 'class',
  theme: {
    extend: {
      colors: {
        surface: themeColor('--theme-surface'),
        fg: themeColor('--theme-fg'),
        line: themeColor('--theme-border'),
        accent: themeColor('--accent'),
        'on-accent': themeColor('--theme-on-accent'),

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
          // C-25：除 paper 外，其它 theme.* 色板已无工具类消费（反色按钮/弹窗
          // 改用 index.css 的 --theme-* 语义令牌）；保留 paper 供既有
          // text-theme-paper-bg 使用点平滑迁移。
          paper: {
            bg: '#FDFBF7',
            surface: '#F5F2EC',
            text: '#1C1917',
            muted: '#78716C',
            border: '#E7E5E4',
            accent: '#E11D48',
          },
        },
        m3e: {
          surface: themeColor('--m3e-surface'),
          container: {
            lowest: themeColor('--m3e-surface-container-lowest'),
            low: themeColor('--m3e-surface-container-low'),
            DEFAULT: themeColor('--m3e-surface-container'),
            default: themeColor('--m3e-surface-container'),
            high: themeColor('--m3e-surface-container-high'),
            highest: themeColor('--m3e-surface-container-highest'),
          },
          'on-surface': themeColor('--m3e-on-surface'),
          'on-surface-variant': themeColor('--m3e-on-surface-variant'),
          outline: themeColor('--m3e-outline'),
          'outline-variant': themeColor('--m3e-outline-variant'),
          primary: themeColor('--m3e-primary'),
          'on-primary': themeColor('--m3e-on-primary'),
          'primary-container': themeColor('--m3e-primary-container'),
          'on-primary-container': themeColor('--m3e-on-primary-container'),
          'secondary-container': themeColor('--m3e-secondary-container'),
          'on-secondary-container': themeColor('--m3e-on-secondary-container'),
          'tertiary-container': themeColor('--m3e-tertiary-container'),
          'on-tertiary-container': themeColor('--m3e-on-tertiary-container'),
          'error-container': themeColor('--m3e-error-container'),
          'on-error-container': themeColor('--m3e-on-error-container'),
          'state-hover': themeColor('--m3e-state-hover'),
          'state-pressed': themeColor('--m3e-state-pressed'),
        },
      },
      borderRadius: {
        'm3e-xs': 'var(--m3e-shape-xs)',
        'm3e-sm': 'var(--m3e-shape-sm)',
        'm3e-md': 'var(--m3e-shape-md)',
        'm3e-lg': 'var(--m3e-shape-lg)',
        'm3e-xl': 'var(--m3e-shape-xl)',
        'm3e-full': 'var(--m3e-shape-full)',
      },
      transitionTimingFunction: {
        'm3e-spatial-fast': 'var(--m3e-spring-spatial-fast)',
        'm3e-spatial-default': 'var(--m3e-spring-spatial-default)',
        'm3e-effects': 'var(--m3e-spring-effects-fast)',
        'm3e-effects-fast': 'var(--m3e-spring-effects-fast)',
      },
      transitionDuration: {
        'm3e-spatial-fast': 'var(--m3e-duration-spatial-fast)',
        'm3e-spatial-default': 'var(--m3e-duration-spatial-default)',
        'm3e-effects': 'var(--m3e-duration-effects-fast)',
      },
      boxShadow: {
        'm3e-1': 'var(--m3e-elevation-1)',
        'm3e-2': 'var(--m3e-elevation-2)',
        'm3e-3': 'var(--m3e-elevation-3)',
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
        // B-31：删除 83MB 未子集化 CJK OTF 后，衬线族走系统 CJK 衬线栈：
        // 拉丁字形仍用随包的 Source Serif 4，CJK 落到各平台系统宋体。
        serif: [
          '"Source Serif 4"',
          '"Source Han Serif SC"',
          '"Noto Serif CJK SC"',
          '"Songti SC"',
          '"STSong"',
          '"SimSun"',
          '"NSimSun"',
          'Georgia',
          'serif',
        ],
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
