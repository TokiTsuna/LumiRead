import React from 'react';
import ReactDOM from 'react-dom/client';
import { App } from './App';
import { ErrorBoundary } from './components/ErrorBoundary';
import './index.css';

// Local fonts for 100% offline typography
import '@fontsource/inter/300.css';
import '@fontsource/inter/400.css';
import '@fontsource/inter/500.css';
import '@fontsource/inter/600.css';
import '@fontsource/inter/700.css';
import '@fontsource/jetbrains-mono/400.css';
import '@fontsource/jetbrains-mono/500.css';
import '@fontsource/jetbrains-mono/600.css';
import '@fontsource/playfair-display/400.css';
import '@fontsource/playfair-display/400-italic.css';
import '@fontsource/playfair-display/600.css';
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
