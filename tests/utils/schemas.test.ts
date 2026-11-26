import test, { mock } from 'node:test';
import assert from 'node:assert/strict';
import type { BookData, BookSourceRef, ReaderSettings } from '@/types/reader';

test('持久化类型与 Schema 一致，BookSourceRef 要求本地来源凭证', async () => {
  const { bookDataSchema, bookSourceRefSchema, readerSettingsSchema, isEqualSettings } =
    await import('@/schemas/reader');
  const { DEFAULT_SETTINGS } = await import('@/services/storage');
  const settings: ReaderSettings = readerSettingsSchema.parse(DEFAULT_SETTINGS);
  assert.ok(isEqualSettings(settings, { ...settings, cjkCornerQuotes: undefined }));
  assert.equal(isEqualSettings(settings, { ...settings, cjkCornerQuotes: true }), false);
  assert.equal(readerSettingsSchema.safeParse({ theme: 'paper' }).success, false);
  assert.equal(settings.readingSpeedCpm, 300);
  assert.equal(readerSettingsSchema.safeParse({ ...settings, readingSpeedCpm: 99 }).success, false);
  assert.equal(
    readerSettingsSchema.safeParse({ ...settings, readingSpeedCpm: 1000 }).success,
    true,
  );

  const raw: BookData = bookDataSchema.parse({
    id: 'text',
    title: 'Text',
    format: 'txt',
    readingProgress: 0,
    fileSize: 4,
    addedAt: 1,
    lastReadAt: 1,
    rawContent: 'text',
  });
  assert.equal(raw.rawContent, 'text');
  const local: BookSourceRef = bookSourceRefSchema.parse({
    kind: 'local',
    path: '/novel.epub',
    token: 'token',
  });
  assert.equal(local.kind, 'local');
  assert.equal(
    bookSourceRefSchema.safeParse({ kind: 'local', path: '/novel.epub' }).success,
    false,
  );
  assert.deepEqual(bookSourceRefSchema.parse({ kind: 'cached' }), { kind: 'cached' });
});

test('bookMeta 解析移除正文载荷与临时封面，同时保留离线封面', async () => {
  const { parseBookMetadata } = await import('../../src/schemas/reader.ts');
  const metadata = {
    id: 'epub',
    title: 'EPUB',
    format: 'epub',
    fileSize: 1,
    addedAt: 1,
    lastReadAt: 1,
    readingProgress: 0,
  };
  assert.deepEqual(
    parseBookMetadata({
      ...metadata,
      rawContent: 'legacy',
      epubBlob: new Blob(),
      coverUrl: 'blob:temporary',
    }),
    metadata,
  );
  assert.equal(
    parseBookMetadata({ ...metadata, coverUrl: 'data:image/png;base64,AA==' })?.coverUrl,
    'data:image/png;base64,AA==',
  );
});

test('bookMeta 严格校验书架标签、阅读状态、置顶与光栅封面', async () => {
  const { bookMetadataSchema, parseBookMetadata } = await import('@/schemas/reader');
  const metadata = {
    id: 'book',
    title: '书籍',
    format: 'epub',
    fileSize: 1,
    addedAt: 1,
    lastReadAt: 1,
    readingProgress: 0,
    tags: ['历史'],
    pinned: true,
    readingStatus: 'unread',
  };
  const validCover = 'data:image/webp;base64,AA==';
  assert.deepEqual(bookMetadataSchema.parse({ ...metadata, coverUrl: validCover }), {
    ...metadata,
    coverUrl: validCover,
  });
  for (const coverUrl of [
    'http://example.test/cover.png',
    'data:image/svg+xml;base64,AA==',
    'data:image/jpeg;base64,AA==#',
    `data:image/png;base64,${'AAAA'.repeat(10_000)}`,
  ]) {
    const legacy = { ...metadata, coverUrl };
    assert.equal(bookMetadataSchema.safeParse(legacy).success, false);
    assert.deepEqual(parseBookMetadata(legacy), metadata);
  }
  for (const invalid of [
    { tags: ['字'.repeat(41)] },
    { tags: Array(21).fill('标签') },
    { pinned: 'yes' },
    { readingStatus: 'paused' },
  ]) {
    assert.equal(bookMetadataSchema.safeParse({ ...metadata, ...invalid }).success, false);
  }
});

test('ReaderSettings 防剧透目录选项兼容旧设置并按布尔字段校验', async () => {
  const { parseSettings, settingsSchema } = await import('../../src/schemas/reader.ts');
  const { DEFAULT_SETTINGS } = await import('../../src/services/storage.ts');
  assert.equal(settingsSchema.safeParse({ theme: 'paper' }).success, true);
  assert.equal(DEFAULT_SETTINGS.spoilerFreeToc, false);
  assert.deepEqual(parseSettings({ spoilerFreeToc: true }), { spoilerFreeToc: true });
  assert.deepEqual(parseSettings({ spoilerFreeToc: false }), { spoilerFreeToc: false });
  const warnMock = mock.method(console, 'warn', () => {});
  try {
    assert.deepEqual(parseSettings({ spoilerFreeToc: 'true', fontSize: 20 }), { fontSize: 20 });
    assert.equal(warnMock.mock.callCount(), 1);
  } finally {
    warnMock.mock.restore();
  }
});

test('81. Zod 校验设置与持久化模型', async () => {
  const { parseSettings, parseBookMetadata, parseHighlight, parseBookmark } =
    await import('../../src/schemas/reader.ts');

  assert.deepEqual(parseSettings({ theme: 'dark' }), { theme: 'dark' });
  // C-68：非法字段逐字段丢弃并告警，全部字段非法时才回落 {}。
  const warnMock = mock.method(console, 'warn', () => {});
  try {
    assert.deepEqual(parseSettings({ theme: 'neon' }), {});
  } finally {
    warnMock.mock.restore();
  }

  const validMeta = parseBookMetadata({
    id: 'b-1',
    title: 'Test',
    format: 'markdown',
    fileSize: 1,
    addedAt: 1,
    lastReadAt: 1,
    readingProgress: 0,
  });
  assert.equal(validMeta?.id, 'b-1');
  assert.equal(parseBookMetadata({ id: 'b-1' }), null);

  assert.equal(
    parseHighlight({ id: 'h-1', bookId: 'b-1', text: 'x', color: 'red', createdAt: 1 }),
    null,
  );
  assert.equal(
    parseBookmark({ id: 'bm-1', bookId: 'b-1', title: 't', location: '10', createdAt: 1 })
      ?.location,
    '10',
  );
});

test('parseSettings 单字段非法时仅丢弃该字段并保留其余字段（C-68）', async () => {
  const { parseSettings } = await import('../../src/schemas/reader.ts');
  const warnMock = mock.method(console, 'warn', () => {});
  try {
    assert.deepEqual(parseSettings({ theme: 'dark', fontSize: '20' }), { theme: 'dark' });
    assert.deepEqual(parseSettings({ fontSize: 12, lineHeight: 99 }), { fontSize: 12 });

    const validSettings = {
      theme: 'sepia',
      fontFamily: 'serif',
      fontSize: 18,
      lineHeight: 1.8,
      letterSpacing: 1,
      paragraphSpacing: 1.2,
      maxWidth: 800,
      textAlign: 'justify',
      readingMode: 'paginated',
      enableMermaid: true,
      ttsRate: 1.2,
      ttsPitch: 1.1,
      ttsVoice: 'zh-CN',
    } as const;
    assert.deepEqual(parseSettings(validSettings), validSettings);
    assert.equal(warnMock.mock.callCount(), 2);
  } finally {
    warnMock.mock.restore();
  }
});

test('parseSettings 非对象输入、未知键与继承键均不进入结果（C-68）', async () => {
  const { parseSettings } = await import('../../src/schemas/reader.ts');
  const warnMock = mock.method(console, 'warn', () => {});
  try {
    for (const input of [null, 'x', [], 42, true] as const) {
      assert.deepEqual(parseSettings(input), {});
    }

    assert.deepEqual(parseSettings({ theme: 'dark', unknownSetting: 'ignored' }), {
      theme: 'dark',
    });

    const inherited: { fontSize?: number } = Object.create({ theme: 'dark' });
    inherited.fontSize = 16;
    assert.deepEqual(parseSettings(inherited), { fontSize: 16 });

    assert.equal(warnMock.mock.callCount(), 0);
  } finally {
    warnMock.mock.restore();
  }
});

test('parseSettings 对每个被丢弃的字段恰好告警一次（C-68）', async () => {
  const { parseSettings } = await import('../../src/schemas/reader.ts');
  const warnMock = mock.method(console, 'warn', () => {});
  try {
    assert.deepEqual(parseSettings({ theme: 'neon', fontSize: '20', ttsRate: 9 }), {});
    assert.deepEqual(
      warnMock.mock.calls.map(call => call.arguments),
      [
        ['settings: dropped invalid field', 'theme'],
        ['settings: dropped invalid field', 'fontSize'],
        ['settings: dropped invalid field', 'ttsRate'],
      ],
    );
  } finally {
    warnMock.mock.restore();
  }
});

test('ReaderSettings 的 TXT 排版选项向后兼容并按字段校验（C-68）', async () => {
  const { parseSettings, settingsSchema } = await import('../../src/schemas/reader.ts');
  const { DEFAULT_SETTINGS } = await import('../../src/services/storage.ts');
  assert.equal(settingsSchema.safeParse({ theme: 'dark' }).success, true);
  assert.equal(DEFAULT_SETTINGS.txtHeuristicUnwrap, true);
  assert.equal(DEFAULT_SETTINGS.cjkCornerQuotes, false);
  assert.deepEqual(parseSettings({ txtHeuristicUnwrap: false, cjkCornerQuotes: true }), {
    txtHeuristicUnwrap: false,
    cjkCornerQuotes: true,
  });
  assert.deepEqual(parseSettings({ txtHeuristicUnwrap: true, cjkCornerQuotes: false }), {
    txtHeuristicUnwrap: true,
    cjkCornerQuotes: false,
  });
  const warnMock = mock.method(console, 'warn', () => {});
  try {
    assert.deepEqual(parseSettings({ txtHeuristicUnwrap: 'true', cjkCornerQuotes: true }), {
      cjkCornerQuotes: true,
    });
    assert.deepEqual(parseSettings({ txtHeuristicUnwrap: false, cjkCornerQuotes: 1 }), {
      txtHeuristicUnwrap: false,
    });
    assert.equal(warnMock.mock.callCount(), 2);
  } finally {
    warnMock.mock.restore();
  }
});

test('parseHighlight 拒绝超过 10000 字符的高亮文本但不限制 note（B-28）', async () => {
  const { parseHighlight } = await import('../../src/schemas/reader.ts');
  const highlight = { id: 'h-1', bookId: 'b-1', color: 'yellow', createdAt: 1 };

  const maxLength = parseHighlight({ ...highlight, text: 'a'.repeat(10000) });
  assert.equal(maxLength?.text.length, 10000);
  assert.equal(parseHighlight({ ...highlight, text: 'a'.repeat(10001) }), null);
  assert.ok(parseHighlight({ ...highlight, text: 'x', note: 'n'.repeat(20000) }));
});
