import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  _electron as electron,
  expect,
  type ElectronApplication,
  type Page,
} from '@playwright/test';

const require = createRequire(import.meta.url);
const __dirname = fileURLToPath(new URL('.', import.meta.url));

export const REPO_ROOT = resolve(__dirname, '../../..');
export const FIXTURE_MD = join(REPO_ROOT, 'tests/fixtures/sample-article/guide.md');
export const FIXTURE_EPUB = join(REPO_ROOT, 'tests/fixtures/multi-chapter.epub');

export interface CspViolationRecord {
  blockedURI: string;
  violatedDirective: string;
  effectiveDirective: string;
}

export interface LaunchLumiReadOptions {
  userDataDir?: string;
  portableExecutableDir?: string;
  filePath?: string;
  exposeGc?: boolean;
  extraArgs?: string[];
  windowSize?: { width: number; height: number };
}

export interface LumiReadAppHandle {
  app: ElectronApplication;
  page: Page;
  userDataDir: string;
  pageErrors: string[];
  consoleErrors: string[];
  getCspViolations: () => Promise<CspViolationRecord[]>;
  assertNoRuntimeErrors: () => Promise<void>;
  spawnSecondInstance: (filePath: string, alternateUserDataDir?: string) => Promise<number>;
  close: (options?: { preserveUserData?: boolean }) => Promise<void>;
}

function assertBuiltArtifactsExist(): void {
  const required = [
    join(REPO_ROOT, 'dist/index.html'),
    join(REPO_ROOT, 'dist-electron/main.js'),
    join(REPO_ROOT, 'dist-electron/preload.cjs'),
  ];
  const missing = required.filter(file => !existsSync(file));
  if (missing.length > 0) {
    throw new Error(
      `Electron E2E 需要先执行 npm run build 生成真实构建产物，缺少：\n  ${missing.join('\n  ')}`,
    );
  }
}

function resolveElectronBinary(): string {
  const binary = require('electron');
  if (typeof binary !== 'string' || !existsSync(binary)) {
    throw new Error(`无法定位本地 Electron 可执行文件：${String(binary)}`);
  }
  return binary;
}

export function createIsolatedUserDataDir(prefix = 'lumiread-e2e-'): string {
  return mkdtempSync(join(tmpdir(), prefix));
}

export function removeUserDataDir(dir: string): void {
  rmSync(dir, { recursive: true, force: true, maxRetries: 12, retryDelay: 120 });
}

export async function launchLumiRead(
  options: LaunchLumiReadOptions = {},
): Promise<LumiReadAppHandle> {
  assertBuiltArtifactsExist();

  const ownsUserDataDir = !options.userDataDir;
  const userDataDir = options.userDataDir ?? createIsolatedUserDataDir();
  const args: string[] = [REPO_ROOT, `--user-data-dir=${userDataDir}`];

  if (options.exposeGc) {
    args.push('--js-flags=--expose-gc');
  }
  if (process.platform === 'linux') {
    args.push('--disable-gpu');
    if (process.env.LUMIREAD_E2E_NO_SANDBOX === '1') {
      args.push('--no-sandbox');
    }
  }
  if (options.extraArgs?.length) {
    args.push(...options.extraArgs);
  }
  if (options.filePath) {
    args.push(options.filePath);
  }

  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (value !== undefined && key !== 'VITE_DEV_SERVER_URL' && key !== 'PORTABLE_EXECUTABLE_DIR') {
      env[key] = value;
    }
  }
  if (options.portableExecutableDir) env.PORTABLE_EXECUTABLE_DIR = options.portableExecutableDir;

  const app = await electron.launch({
    args,
    cwd: REPO_ROOT,
    env,
  });

  const pageErrors: string[] = [];
  const consoleErrors: string[] = [];

  try {
    const page = await app.firstWindow();
    const { width, height } = options.windowSize ?? { width: 1280, height: 840 };
    await app.evaluate(
      ({ BrowserWindow }, size) => {
        const win = BrowserWindow.getAllWindows()[0];
        if (!win) return;
        win.setBounds({ x: 40, y: 40, width: size.width, height: size.height });
      },
      { width, height },
    );

    page.on('pageerror', error => {
      pageErrors.push(error.stack || error.message);
    });
    page.on('console', message => {
      if (message.type() === 'error') {
        consoleErrors.push(message.text());
      }
    });

    await page.waitForLoadState('domcontentloaded');
    await page.evaluate(() => {
      const storeKey = '__lumireadE2eCspViolations';
      const win = window as unknown as Record<string, unknown>;
      if (!Array.isArray(win[storeKey])) {
        const records: Array<{
          blockedURI: string;
          violatedDirective: string;
          effectiveDirective: string;
        }> = [];
        win[storeKey] = records;
        document.addEventListener('securitypolicyviolation', event => {
          records.push({
            blockedURI: event.blockedURI,
            violatedDirective: event.violatedDirective,
            effectiveDirective: event.effectiveDirective,
          });
        });
      }
    });

    const getCspViolations = async (): Promise<CspViolationRecord[]> =>
      page.evaluate(() => {
        const win = window as unknown as {
          __lumireadE2eCspViolations?: CspViolationRecord[];
        };
        return [...(win.__lumireadE2eCspViolations ?? [])];
      });

    const assertNoRuntimeErrors = async (): Promise<void> => {
      const cspViolations = await getCspViolations();
      expect(pageErrors, `存在未捕获渲染进程异常:\n${pageErrors.join('\n')}`).toEqual([]);
      expect(consoleErrors, `存在控制台错误:\n${consoleErrors.join('\n')}`).toEqual([]);
      expect(
        cspViolations,
        `存在 CSP 违规拦截:\n${JSON.stringify(cspViolations, null, 2)}`,
      ).toEqual([]);
    };

    const spawnSecondInstance = async (
      filePath: string,
      alternateUserDataDir = userDataDir,
    ): Promise<number> => {
      const binary = resolveElectronBinary();
      const childArgs = [REPO_ROOT, `--user-data-dir=${alternateUserDataDir}`];
      if (process.platform === 'linux') {
        childArgs.push('--disable-gpu');
        if (process.env.LUMIREAD_E2E_NO_SANDBOX === '1') {
          childArgs.push('--no-sandbox');
        }
      }
      childArgs.push(filePath);

      return new Promise<number>((resolveExit, rejectExit) => {
        const child = spawn(binary, childArgs, {
          cwd: REPO_ROOT,
          env,
          stdio: 'ignore',
        });
        const timer = setTimeout(() => {
          child.kill();
          rejectExit(new Error(`单实例二次启动超时未退出：${filePath}`));
        }, 20_000);
        child.once('error', error => {
          clearTimeout(timer);
          rejectExit(error);
        });
        child.once('exit', code => {
          clearTimeout(timer);
          resolveExit(code ?? 0);
        });
      });
    };

    const close = async (closeOptions?: { preserveUserData?: boolean }): Promise<void> => {
      try {
        await app.close();
      } finally {
        const shouldRemove = ownsUserDataDir && !closeOptions?.preserveUserData;
        if (shouldRemove) {
          removeUserDataDir(userDataDir);
        }
      }
    };

    return {
      app,
      page,
      userDataDir,
      pageErrors,
      consoleErrors,
      getCspViolations,
      assertNoRuntimeErrors,
      spawnSecondInstance,
      close,
    };
  } catch (error) {
    await app.close().catch(() => {});
    if (ownsUserDataDir) {
      removeUserDataDir(userDataDir);
    }
    throw error;
  }
}
