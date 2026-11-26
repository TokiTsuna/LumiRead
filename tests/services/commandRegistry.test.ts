import assert from 'node:assert/strict';
import test from 'node:test';
import { searchCommands, type CommandEntry } from '@/services/commandRegistry';

const entries: CommandEntry[] = [
  { id: 'open', kind: 'command', label: '打开文件', keywords: ['open file'], run() {} },
  { id: 'theme', kind: 'command', label: '切换主题', keywords: ['theme'], run() {} },
  { id: 'outline', kind: 'outline', label: '第二章：文件', run() {} },
  { id: 'book', kind: 'book', label: '文件手册', keywords: ['Café'], run() {} },
];

test('命令面板按前缀筛选命令、大纲与书架，支持空查询和全角输入', () => {
  const ids = (query: string) => searchCommands(entries, query).map(entry => entry.id);
  assert.deepEqual(ids(''), ['open', 'theme', 'outline', 'book']);
  assert.deepEqual(ids(' > '), ['open', 'theme']);
  assert.deepEqual(ids('＃ 文件'), ['outline']);
  assert.deepEqual(ids('@cafe'), ['book']);
  assert.deepEqual(ids('#没有这一章'), []);
});

test('命令面板优先连续匹配，再匹配子序列，并限制挂载的选项数量', () => {
  assert.deepEqual(
    searchCommands(entries, '文件').map(entry => entry.id),
    ['book', 'open', 'outline'],
  );
  assert.equal(searchCommands(entries, '> opfl')[0]?.id, 'open');
  assert.equal(searchCommands(entries, 'tm')[0]?.id, 'theme');
  assert.equal(searchCommands(entries, '', 2).length, 2);
});
