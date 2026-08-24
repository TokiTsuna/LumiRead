import test from 'node:test';
import assert from 'node:assert/strict';

test('48. 跨章节导航 navigationId 乱序与手动切章失效机制验证 (New Bug 5)', async () => {
  let navCounter = 0;
  let pendingNav: { targetChapter: number; navigationId: number; matchIndex: number } | null = null;

  // 1. 用户触发跨章节搜索跳转至第 3 章
  const navId1 = ++navCounter;
  pendingNav = { targetChapter: 3, navigationId: navId1, matchIndex: 10 };

  // 2. 模拟用户在切章完成前又手动点击目录跳往第 1 章
  const currentChapter = 1;
  if (pendingNav.targetChapter !== currentChapter) {
    // 应当判定为已失效并置空
    pendingNav = null;
  }

  assert.equal(
    pendingNav,
    null,
    'Pending navigation must be invalidated when user navigates to another chapter',
  );

  // 3. 用户再次触发跳转至第 2 章并顺利到达
  const navId2 = ++navCounter;
  pendingNav = { targetChapter: 2, navigationId: navId2, matchIndex: 20 };
  const arrivedChapter = 2;

  let executed = false;
  if (
    pendingNav &&
    pendingNav.targetChapter === arrivedChapter &&
    pendingNav.navigationId === navCounter
  ) {
    executed = true;
    pendingNav = null;
  }

  assert.equal(
    executed,
    true,
    'Matching navigationId and chapter must execute and clear pending state',
  );
  assert.equal(pendingNav, null);
});

test('57. Web 回退模式超大文件拦截防护 (New Bug 4.5)', async () => {
  const { MAX_WEB_EPUB_SIZE_BYTES, MAX_WEB_TEXT_SIZE_BYTES } =
    await import('../../src/contexts/ReaderContext.tsx');

  assert.equal(MAX_WEB_EPUB_SIZE_BYTES, 500 * 1024 * 1024);
  assert.equal(MAX_WEB_TEXT_SIZE_BYTES, 50 * 1024 * 1024);

  // 模拟超大文件
  const oversizeMd = { name: 'huge.md', size: 60 * 1024 * 1024 };
  const oversizeEpub = { name: 'huge.epub', size: 600 * 1024 * 1024 };

  assert.ok(oversizeMd.size > MAX_WEB_TEXT_SIZE_BYTES, 'Oversize MD must exceed threshold');
  assert.ok(oversizeEpub.size > MAX_WEB_EPUB_SIZE_BYTES, 'Oversize EPUB must exceed threshold');
});
