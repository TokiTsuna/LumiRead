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
