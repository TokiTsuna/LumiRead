import test from 'node:test';
import assert from 'node:assert/strict';
import { buildBookMetadata } from '../../src/utils/bookMetadata';
import { BookMetadata } from '../../src/types/reader';

test('buildBookMetadata creates a fresh metadata entry when no existing book is present', () => {
  const meta = buildBookMetadata({
    id: 'book-new',
    title: 'New Book',
    format: 'markdown',
    fileSize: 100,
    sourcePath: '/tmp/new.md',
  });

  assert.equal(meta.id, 'book-new');
  assert.equal(meta.title, 'New Book');
  assert.equal(meta.format, 'markdown');
  assert.equal(meta.fileSize, 100);
  assert.equal(meta.readingProgress, 0);
  assert.equal(meta.sourcePath, '/tmp/new.md');
  assert.ok(meta.addedAt > 0);
  assert.ok(meta.lastReadAt > 0);
});

test('buildBookMetadata preserves reading progress and location from an existing book', () => {
  const existing: BookMetadata = {
    id: 'book-existing',
    title: 'Old Title',
    format: 'epub',
    fileSize: 200,
    addedAt: 1000,
    lastReadAt: 2000,
    readingProgress: 42,
    currentLocation: '12.5',
    currentChapterIndex: 2,
    totalChapters: 5,
    wordCount: 100,
    sourcePath: '/old/path.epub',
  };

  const meta = buildBookMetadata({
    id: existing.id,
    title: 'New Title',
    format: 'epub',
    fileSize: 300,
    existing,
  });

  assert.equal(meta.title, 'New Title');
  assert.equal(meta.fileSize, 300);
  assert.equal(meta.readingProgress, 42);
  assert.equal(meta.currentLocation, '12.5');
  assert.equal(meta.currentChapterIndex, 2);
  assert.equal(meta.totalChapters, 5);
  assert.equal(meta.wordCount, 100);
  assert.equal(meta.addedAt, 1000);
});

test('buildBookMetadata refreshes sourcePath with the newly observed path (moved/renamed file)', () => {
  const existing: BookMetadata = {
    id: 'book-moved',
    title: 'Moved Book',
    format: 'markdown',
    fileSize: 100,
    addedAt: 1000,
    lastReadAt: 2000,
    readingProgress: 0,
    sourcePath: '/old/path.md',
  };

  const meta = buildBookMetadata({
    id: existing.id,
    title: existing.title,
    format: 'markdown',
    fileSize: 100,
    existing,
    sourcePath: '/new/location.md',
  });

  assert.equal(meta.sourcePath, '/new/location.md');
});

test('buildBookMetadata keeps the existing sourcePath when no path is observed', () => {
  const existing: BookMetadata = {
    id: 'book-kept',
    title: 'Kept Path Book',
    format: 'epub',
    fileSize: 300,
    addedAt: 1000,
    lastReadAt: 2000,
    readingProgress: 10,
    sourcePath: '/library/kept.epub',
  };

  const meta = buildBookMetadata({
    id: existing.id,
    title: existing.title,
    format: 'epub',
    fileSize: 300,
    existing,
  });

  assert.equal(meta.sourcePath, '/library/kept.epub');
});
