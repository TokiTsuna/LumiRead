import test from 'node:test';
import assert from 'node:assert/strict';

import type { TocItem } from '../../../src/types/reader';
import {
  buildTocActiveMap,
  filterTocTree,
  formatBookmarkProgress,
  formatSidebarDate,
  formatTocNumber,
  highlightColorDotClass,
  isTocItemDirectActive,
} from '../../../src/components/sidebar/tocUtils.ts';
// 兼容导出：原有公共 API 必须仍可从 Sidebar.tsx 导入（frozen test 依赖此路径）。
import * as SidebarModule from '../../../src/components/Sidebar.tsx';

const tocFixture: TocItem[] = [
  {
    id: 'ch-1',
    title: '第一章',
    level: 1,
    href: 'text/ch1.xhtml',
    children: [
      { id: 'ch-1-a', title: '子节一', level: 2, href: 'text/ch1.xhtml', hash: 'sec1' },
      { id: 'ch-1-b', title: '子节二', level: 2, href: 'text/ch1.xhtml', hash: 'sec2' },
    ],
  },
  { id: 'ch-2', title: '第二章', level: 1, href: 'text/ch2.xhtml' },
];

test('B-34 formatTocNumber 生成层级编号', () => {
  assert.equal(formatTocNumber(1, 0, ''), '01');
  assert.equal(formatTocNumber(1, 9, ''), '10');
  assert.equal(formatTocNumber(2, 0, '01'), '01.1');
  assert.equal(formatTocNumber(3, 2, '01.1'), '01.1.3');
  assert.equal(formatTocNumber(2, 0, ''), '1', '缺少父前缀时退化为本地序号');
});

test('B-34 formatSidebarDate 是纯函数：非法时间戳返回空串，locale 可控', () => {
  const timestamp = 1700000000000;
  assert.equal(
    formatSidebarDate(timestamp, 'en-US'),
    new Date(timestamp).toLocaleDateString('en-US'),
  );
  assert.equal(
    formatSidebarDate(timestamp, 'zh-CN'),
    new Date(timestamp).toLocaleDateString('zh-CN'),
  );
  assert.equal(formatSidebarDate(Number.NaN, 'en-US'), '');
  assert.equal(formatSidebarDate(Number.POSITIVE_INFINITY, 'en-US'), '');
});

test('B-34 formatBookmarkProgress 解析 location 百分比并兜底 0%', () => {
  assert.equal(formatBookmarkProgress('45'), '45%');
  assert.equal(formatBookmarkProgress('45.6'), '46%');
  assert.equal(formatBookmarkProgress(12.2), '12%');
  assert.equal(formatBookmarkProgress(undefined), '0%');
  assert.equal(formatBookmarkProgress('not-a-number'), '0%');
});

test('B-34 highlightColorDotClass 覆盖五种颜色并回退紫色', () => {
  assert.equal(highlightColorDotClass('yellow'), 'bg-yellow-400');
  assert.equal(highlightColorDotClass('green'), 'bg-emerald-400');
  assert.equal(highlightColorDotClass('blue'), 'bg-blue-400');
  assert.equal(highlightColorDotClass('pink'), 'bg-pink-400');
  assert.equal(highlightColorDotClass('purple'), 'bg-purple-400');
  assert.equal(highlightColorDotClass('unknown'), 'bg-purple-400');
});

test('B-34 filterTocTree 父命中保留子级、子命中只保留命中链且不修改原树', () => {
  const parentMatch = filterTocTree(tocFixture, '第一章');
  assert.equal(parentMatch.length, 1);
  assert.equal(parentMatch[0].children?.length, 2);

  const childMatch = filterTocTree(tocFixture, '子节二');
  assert.deepEqual(
    childMatch[0].children?.map(child => child.id),
    ['ch-1-b'],
  );
  assert.equal(tocFixture[0].children?.length, 2, '过滤不得修改原始目录');
  assert.equal(filterTocTree(tocFixture, '   '), tocFixture, '空白过滤等价于不过滤');
});

test('B-34 活跃态 Map 按 item.id 建表，祖先链标记 descendant，null 短路', () => {
  const nested: TocItem[] = [
    {
      id: 'n1',
      title: '第一部',
      level: 1,
      children: [
        {
          id: 'n2',
          title: '第一章',
          level: 2,
          children: [{ id: 'n3', title: '第一节', level: 3, targetId: 'target-n3' }],
        },
      ],
    },
  ];
  const map = buildTocActiveMap(nested, 'target-n3');
  assert.equal(map.get('n3')?.direct, true);
  assert.equal(map.get('n2')?.descendant, true);
  assert.equal(map.get('n1')?.descendant, true);
  assert.equal(buildTocActiveMap(nested, null).size, 0);

  // 同 XHTML 多锚点：只有章节级条目按 href 直接点亮。
  const sameChapter: TocItem[] = [
    { id: 'c1', title: '第一章', level: 1, href: 'text/ch1.xhtml' },
    { id: 'c1-a', title: '第一节', level: 2, href: 'text/ch1.xhtml', hash: 'a' },
  ];
  assert.equal(isTocItemDirectActive(sameChapter[0], 'text/ch1.xhtml'), true);
  assert.equal(isTocItemDirectActive(sameChapter[1], 'text/ch1.xhtml'), false);
  assert.equal(isTocItemDirectActive(sameChapter[1], sameChapter[1].id), true);
});

test('B-34 Sidebar.tsx 保持原有公共导出（纯函数 + 组件）', () => {
  assert.equal(typeof SidebarModule.Sidebar, 'object', 'Sidebar 必须是 React.memo 组件对象');
  assert.equal(SidebarModule.buildTocActiveMap, buildTocActiveMap);
  assert.equal(SidebarModule.filterTocTree, filterTocTree);
  assert.equal(SidebarModule.formatTocNumber, formatTocNumber);
  assert.equal(SidebarModule.isTocItemDirectActive, isTocItemDirectActive);
});

test('computeUnreadTocIds 按前序遍历只模糊当前节点之后的子节与后续章节', async () => {
  const { computeUnreadTocIds } = await import('../../../src/components/sidebar/tocUtils.ts');
  assert.deepEqual([...computeUnreadTocIds(tocFixture, 'ch-1')], ['ch-1-a', 'ch-1-b', 'ch-2']);
  assert.deepEqual([...computeUnreadTocIds(tocFixture, 'ch-1-a')], ['ch-1-b', 'ch-2']);
  assert.deepEqual([...computeUnreadTocIds(tocFixture, 'ch-1-b')], ['ch-2']);
  assert.deepEqual([...computeUnreadTocIds(tocFixture, 'ch-2')], []);
});

test('computeUnreadTocIds 空目录、单章、空活跃 ID 和未知 ID 均不模糊', async () => {
  const { computeUnreadTocIds } = await import('../../../src/components/sidebar/tocUtils.ts');
  assert.equal(computeUnreadTocIds([], 'ch-1').size, 0);
  assert.equal(computeUnreadTocIds([tocFixture[1]], 'ch-2').size, 0);
  assert.equal(computeUnreadTocIds(tocFixture, '').size, 0);
  assert.equal(computeUnreadTocIds(tocFixture, 'missing').size, 0);
});

test('computeUnreadTocIds EPUB href 规范化、锚点边界与 targetId 精确匹配', async () => {
  const { computeUnreadTocIds } = await import('../../../src/components/sidebar/tocUtils.ts');
  assert.deepEqual(
    [...computeUnreadTocIds(tocFixture, '/text/ch1.xhtml')],
    ['ch-1-a', 'ch-1-b', 'ch-2'],
  );
  assert.deepEqual([...computeUnreadTocIds(tocFixture, 'ch1.xhtml#sec2')], ['ch-2']);
  assert.equal(computeUnreadTocIds(tocFixture, 'ch11.xhtml').size, 0);
  const markdown: TocItem[] = [
    {
      id: 'a',
      title: '一',
      level: 1,
      children: [{ id: 'a1', targetId: 'heading-a1', title: '子节', level: 2 }],
    },
    { id: 'b', title: '二', level: 1 },
  ];
  assert.deepEqual([...computeUnreadTocIds(markdown, 'heading-a1')], ['b']);
});
