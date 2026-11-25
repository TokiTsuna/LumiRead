#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';

const files = process.argv.slice(2).filter(arg => arg !== '--');
if (files.length === 0) {
  console.error('用法：npm run test:file -- <tests/相对路径> [更多测试文件...]');
  console.error('示例：npm run test:file -- utils/linkUtils.test.ts');
  process.exit(1);
}

const viteNodeBin = resolve('node_modules/vite-node/vite-node.mjs');
if (!existsSync(viteNodeBin)) {
  console.error('未找到 node_modules/vite-node/vite-node.mjs，请先运行 npm ci 或 npm install');
  process.exit(1);
}

const result = spawnSync(process.execPath, [viteNodeBin, 'tests/index.test.ts'], {
  stdio: 'inherit',
  env: {
    ...process.env,
    LUMIREAD_TEST_FILE: files.join(','),
  },
});

if (result.error) {
  console.error(result.error);
  process.exit(1);
}
process.exit(result.status ?? 1);
