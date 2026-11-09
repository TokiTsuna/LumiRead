import React from 'react';
import ReactDOM from 'react-dom/client';
import { App } from './App';
import { ErrorBoundary } from './components/ErrorBoundary';
import './index.css';

// Local fonts for 100% offline typography
// B-31：Playfair Display 在应用内没有任何 font-family 消费（死资源），已删除
// 其导入；衬线族改走 tailwind.config.js 的系统 CJK 衬线栈，不再加载 83MB OTF。
// 仍随包提供的是拉丁正文/等宽字体与 Source Serif 4，均以 font-display:swap 加载。
import '@fontsource/inter/300.css';
import '@fontsource/inter/400.css';
import '@fontsource/inter/500.css';
import '@fontsource/inter/600.css';
import '@fontsource/inter/700.css';
import '@fontsource/jetbrains-mono/400.css';
import '@fontsource/jetbrains-mono/500.css';
import '@fontsource/jetbrains-mono/600.css';
import '@fontsource/source-serif-4/400.css';
import '@fontsource/source-serif-4/400-italic.css';
import '@fontsource/source-serif-4/600.css';

// Local KaTeX stylesheet（Highlight.js 代码主题改为按阅读主题动态切换，见 codeTheme.ts）
import 'katex/dist/katex.min.css';
import githubLightUrl from 'highlight.js/styles/github.min.css?url';
import githubDarkUrl from 'highlight.js/styles/github-dark.min.css?url';
import { registerCodeThemeUrls, applyCodeTheme } from './utils/codeTheme';

// 注册代码高亮样式表 URL，并先按默认主题 paper（浅色）应用，避免首屏代码无样式。
registerCodeThemeUrls({ github: githubLightUrl, 'github-dark': githubDarkUrl });
applyCodeTheme('paper');

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </React.StrictMode>,
);
