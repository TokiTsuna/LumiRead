import { BrowserWindow, type BrowserWindow as ParentWindow } from 'electron';

/** A dedicated, sandboxed window with no preload or connection to the reader renderer. */
export async function readCredentialDialog(
  parent: ParentWindow,
  slot: string,
): Promise<string | null> {
  const window = new BrowserWindow({
    parent,
    modal: true,
    show: false,
    width: 460,
    height: 235,
    resizable: false,
    title: '录入服务凭证',
    autoHideMenuBar: true,
    webPreferences: {
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      spellcheck: false,
      devTools: false,
    },
  });
  const contents = window.webContents;
  contents.setWindowOpenHandler(() => ({ action: 'deny' }));
  contents.on('will-navigate', event => event.preventDefault());
  contents.on('before-input-event', (_event, input) => {
    if (input.key === 'Escape' && !window.isDestroyed()) window.close();
  });
  const closed = new Promise<null>(resolve => window.once('closed', () => resolve(null)));
  try {
    const page = `<!doctype html><html lang="zh-CN"><meta charset="utf-8">
      <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; form-action 'none'">
      <style>body{font:16px system-ui;padding:18px;color-scheme:light dark}label,input{display:block}
      input{box-sizing:border-box;width:100%;margin:10px 0}button{margin-right:10px}</style>
      <form><label for="key">${slot === 'webhook-url' ? '完整 Webhook URL' : '服务凭证'}（当前会话）</label>
      <input id="key" type="password" maxlength="4096" required autocomplete="off" autofocus>
      <button type="submit">保存</button><button type="button" id="cancel">取消</button></form>`;
    await contents.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(page));
    const input: Promise<unknown> = contents
      .executeJavaScript(
        `new Promise(resolve => {
      const key = document.getElementById('key');
      document.querySelector('form').addEventListener('submit', event => {
        event.preventDefault();
        const value = key.value.trim();
        key.value = '';
        resolve(value);
      });
      document.getElementById('cancel').addEventListener('click', () => resolve(null));
    })`,
      )
      .catch(() => null);
    window.show();
    const value = await Promise.race([input, closed]);
    return typeof value === 'string' && value.length <= 4096 && /^[\x21-\x7e]+$/.test(value)
      ? value
      : null;
  } finally {
    if (!window.isDestroyed()) window.destroy();
  }
}
