import assert from 'node:assert/strict';
import test, { before } from 'node:test';
import JSZip from 'jszip';
import { parseEpub, EpubBudgetExceededError } from '@/services/epubParser';
import { createPurifier } from '@/utils/sanitizeFactory';
import { installDomGlobals } from '../helpers/jsdom';
import { searchEpubSessionOutcome } from '@/services/search';
import { buildRemainingBookTextChunked } from '@/services/ttsText';

before(createPurifier);

async function fixture(
  first = '<p>第一章<img src="one.png"></p>',
  second = '<p>第二章<img src="two.png"></p>',
  imageSize = 8,
) {
  const entries: Record<string, string | Uint8Array> = {
    'META-INF/container.xml':
      '<container><rootfiles><rootfile full-path="book.opf"/></rootfiles></container>',
    'book.opf':
      '<package><metadata><title>按需书籍</title></metadata><manifest><item id="one" href="one.xhtml" media-type="application/xhtml+xml"/><item id="two" href="two.xhtml" media-type="application/xhtml+xml"/></manifest><spine><itemref idref="one"/><itemref idref="two"/></spine></package>',
    'one.xhtml': first,
    'two.xhtml': second,
    'one.png': new Uint8Array(imageSize),
    'two.png': new Uint8Array(imageSize),
  };
  const zip = new JSZip();
  for (const [name, data] of Object.entries(entries)) zip.file(name, data);
  const bytes = await zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
  const sizes = Object.fromEntries(
    Object.entries(entries).map(([name, data]) => [
      name,
      typeof data === 'string' ? new TextEncoder().encode(data).length : data.length,
    ]),
  );
  return { bytes, sizes };
}

test('EPUB 打开仅建立章节索引，按需解压正文并在切章后释放旧图片', async () => {
  const env = await installDomGlobals();
  const created: string[] = [];
  const revoked: string[] = [];
  env.patch(URL, {
    createObjectURL: () => {
      const url = `blob:chapter-${created.length}`;
      created.push(url);
      return url;
    },
    revokeObjectURL: (url: string) => {
      revoked.push(url);
    },
  });
  try {
    const data = await fixture();
    const result = await parseEpub(data.bytes, { lazyChapters: true });
    assert.ok(result.session);
    assert.deepEqual(
      result.chapters.map(chapter => chapter.htmlContent),
      ['', ''],
    );
    assert.deepEqual(created, []);
    const one = await result.session.readChapter(0);
    assert.match(one.htmlContent, /第一章/);
    assert.equal(created.length, 1);
    assert.equal(await result.session.readChapter(0), one);
    const textOnly = await result.session.readChapter(1, false);
    assert.match(textOnly.htmlContent, /第二章/);
    assert.equal(created.length, 1, '搜索和朗读不得建立图片 Blob');
    await result.session.readChapter(1);
    result.session.retainChapter(1);
    assert.deepEqual(revoked, ['blob:chapter-0']);
    assert.deepEqual(result.blobUrls, ['blob:chapter-1']);
    assert.deepEqual(
      result.chapters.map(chapter => chapter.htmlContent),
      ['', ''],
    );
    result.session.dispose();
    assert.deepEqual(new Set(revoked), new Set(created));
    await assert.rejects(result.session.readChapter(0), /关闭/);
  } finally {
    env.restore();
  }
});

test('EPUB 后台读取被交互章抢占，随后重启并按原请求交付', async () => {
  const { createEpubReadQueue } = await import('@/services/epubSession');
  const queue = createEpubReadQueue();
  const events: string[] = [];
  let calls = 0;
  const background = queue.run(
    async signal => {
      events.push('background:start');
      if (++calls === 1) {
        await new Promise<never>((_, reject) =>
          signal.addEventListener(
            'abort',
            () => {
              events.push('background:preempted');
              reject(signal.reason);
            },
            { once: true },
          ),
        );
      }
      events.push('background:finished');
      return 'text';
    },
    { priority: 'background' },
  );
  const interactive = queue.run(async () => {
    events.push('interactive:finished');
    return 'chapter';
  });
  assert.equal(await interactive, 'chapter');
  assert.equal(await background, 'text');
  assert.deepEqual(events, [
    'background:start',
    'background:preempted',
    'interactive:finished',
    'background:start',
    'background:finished',
  ]);
  queue.dispose();
});

test('EPUB 搜索只净化候选章，并复用精确语料保持搜索坐标', async () => {
  const env = await installDomGlobals();
  const purifier = createPurifier();
  let sanitized = 0;
  const count = (node: Node) => {
    if (node.nodeName === 'P') sanitized++;
  };
  purifier.addHook('beforeSanitizeElements', count);
  try {
    const { bytes } = await fixture(
      '<p>公式 &notit;；&am<!--分段-->p;，读<strong>者</strong></p>',
      '<p>其他章节</p>',
    );
    const { chapters, session } = await parseEpub(bytes, { lazyChapters: true });
    assert.ok(session);
    try {
      const empty = await searchEpubSessionOutcome(chapters, session, '没有出现的字');
      assert.equal(empty.totalMatched, 0);
      assert.equal(sanitized, 0);
      for (const query of ['读者', '¬it;', '&amp;']) {
        const outcome = await searchEpubSessionOutcome(chapters, session, query);
        assert.equal(outcome.totalMatched, 1, query);
        assert.equal(outcome.matches[0]?.chapterIndex, 0);
        assert.equal(outcome.matches[0]?.matchIndex, 0);
      }
      assert.equal(sanitized, 1);
    } finally {
      session.dispose();
    }
  } finally {
    purifier.removeHook('beforeSanitizeElements', count);
    env.restore();
  }
});

test('按需章节读取累计真实解压预算，重复阅读不重复记账，超限后中止会话', async () => {
  const env = await installDomGlobals();
  try {
    const data = await fixture(`<p>${'甲'.repeat(200)}</p>`, `<p>${'乙'.repeat(200)}</p>`);
    const total =
      Object.values(data.sizes).reduce((sum, size) => sum + size, 0) -
      data.sizes['one.png'] -
      data.sizes['two.png'];
    const result = await parseEpub(data.bytes, {
      lazyChapters: true,
      maxTotalUncompressedBytes: total - 1,
    });
    assert.ok(result.session);
    for (let i = 0; i < 4; i++) await result.session.readChapter(0, false);
    await assert.rejects(
      result.session.readChapter(1, false),
      (error: unknown) => error instanceof EpubBudgetExceededError && error.scope === 'total',
    );
    await assert.rejects(result.session.readChapter(0), EpubBudgetExceededError);
  } finally {
    env.restore();
  }
});

test('按需图片在访问时检查单条目预算，未访问资源不会预先解压', async () => {
  const env = await installDomGlobals();
  try {
    const data = await fixture(undefined, undefined, 2048);
    const result = await parseEpub(data.bytes, { lazyChapters: true, maxSingleEntryBytes: 1024 });
    assert.ok(result.session);
    const text = await result.session.readChapter(0, false);
    assert.match(text.htmlContent, /第一章/);
    await assert.rejects(
      result.session.readChapter(0),
      (error: unknown) =>
        error instanceof EpubBudgetExceededError && error.scope === 'single-entry',
    );
  } finally {
    env.restore();
  }
});

test('按需 EPUB 全文搜索和朗读覆盖未打开章节，不创建图片或保留全章 HTML', async () => {
  const env = await installDomGlobals();
  let imageReads = 0;
  env.patch(URL, {
    createObjectURL: () => {
      imageReads++;
      return 'blob:unused';
    },
  });
  try {
    const data = await fixture(
      '<p>目标<strong>中文</strong>。<img src="one.png"></p>',
      `<p>${'目标中文。'.repeat(70)}<img src="two.png"></p>`,
    );
    const result = await parseEpub(data.bytes, { lazyChapters: true });
    assert.ok(result.session);
    const outcome = await searchEpubSessionOutcome(result.chapters, result.session, '目标中文');
    assert.equal(outcome.totalMatched, 71);
    assert.equal(outcome.matches.length, 21);
    assert.equal(outcome.matches[1].chapterIndex, 1);
    assert.equal(outcome.matches[1].matchIndex, 0);
    assert.equal(outcome.truncated, true);
    const spoken = await buildRemainingBookTextChunked(result.chapters, 0, {
      loadChapter: index => result.session!.readChapter(index, false),
      yieldBetweenSlices: async () => {},
    });
    assert.equal(spoken.chaptersIncluded, 2);
    assert.ok(spoken.text.includes('目标中文。'));
    assert.equal(imageReads, 0);
    assert.deepEqual(
      result.chapters.map(chapter => chapter.htmlContent),
      ['', ''],
    );
    result.session.dispose();
  } finally {
    env.restore();
  }
});

test('相邻章节中同名相对图片按 ZIP 完整路径隔离，不复用另一目录的资源', async () => {
  const env = await installDomGlobals();
  const sizes = new Map<string, number>();
  env.patch(URL, {
    createObjectURL: (blob: Blob) => {
      const url = `blob:image-${sizes.size}`;
      sizes.set(url, blob.size);
      return url;
    },
    revokeObjectURL: () => {},
  });
  try {
    const zip = await JSZip.loadAsync((await fixture()).bytes);
    zip.file(
      'book.opf',
      '<package><manifest><item id="one" href="A/one.xhtml"/><item id="two" href="B/two.xhtml"/></manifest><spine><itemref idref="one"/><itemref idref="two"/></spine></package>',
    );
    zip.file('A/one.xhtml', '<p><img src="same.png"></p>');
    zip.file('B/two.xhtml', '<p><img src="same.png"></p>');
    zip.file('A/same.png', new Uint8Array(3));
    zip.file('B/same.png', new Uint8Array(7));
    const result = await parseEpub(await zip.generateAsync({ type: 'uint8array' }), {
      lazyChapters: true,
    });
    assert.ok(result.session);
    const one = await result.session.readChapter(0);
    const two = await result.session.readChapter(1);
    assert.ok(one.htmlContent.includes('blob:image-0'));
    assert.ok(two.htmlContent.includes('blob:image-1'));
    assert.deepEqual([...sizes.values()], [3, 7]);
    result.session.dispose();
  } finally {
    env.restore();
  }
});

test('按需资源伪造解压长度仍按实际 chunk 拦截，通知安全中止并释放已打开图片', async () => {
  const env = await installDomGlobals();
  const released: string[] = [];
  let nextUrl = 0;
  env.patch(URL, {
    createObjectURL: () => `blob:budget-${nextUrl++}`,
    revokeObjectURL: (url: string) => {
      released.push(url);
    },
  });
  try {
    const zip = await JSZip.loadAsync((await fixture()).bytes);
    zip.file('two.png', new Uint8Array(2048));
    const bytes = await zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    let tampered = false;
    for (let offset = 0; offset + 46 < bytes.length; offset++) {
      if (view.getUint32(offset, true) !== 0x02014b50) continue;
      const length = view.getUint16(offset + 28, true);
      if (
        new TextDecoder().decode(bytes.subarray(offset + 46, offset + 46 + length)) === 'two.png'
      ) {
        view.setUint32(offset + 24, 1, true);
        tampered = true;
        break;
      }
    }
    assert.equal(tampered, true);
    const result = await parseEpub(bytes, { lazyChapters: true, maxSingleEntryBytes: 1024 });
    assert.ok(result.session);
    await result.session.readChapter(0);
    const failures: Error[] = [];
    result.session.onFatalError(error => failures.push(error));
    await assert.rejects(
      result.session.readChapter(1),
      (error: unknown) =>
        error instanceof EpubBudgetExceededError && error.trigger === 'actual-bytes',
    );
    assert.equal(failures.length, 1);
    assert.deepEqual(result.blobUrls, []);
    assert.deepEqual(released, ['blob:budget-0']);
    await assert.rejects(result.session.readChapter(0), EpubBudgetExceededError);
    assert.equal(failures.length, 1);
  } finally {
    env.restore();
  }
});
