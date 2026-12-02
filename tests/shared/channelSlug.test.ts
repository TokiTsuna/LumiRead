import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { branchToChannelSlug, isValidGitBranchName } from '../../shared/channelSlug';

test('validates Git branch names before deriving update channels', () => {
  for (const branch of ['main', 'EXP', 'feature/a-v2.0', 'a'.repeat(100)]) {
    assert.equal(isValidGitBranchName(branch), true, branch);
  }
  for (const branch of [
    '',
    'a'.repeat(101),
    '-option',
    '/start',
    'end/',
    '.start',
    'end.',
    '../outside',
    'a//b',
    'a/.hidden',
    'a.lock/b',
    'a/b.lock',
    'a@{b',
    'a\\b',
    'a b',
    'a\n',
    'a\x00',
  ]) {
    assert.equal(isValidGitBranchName(branch), false, branch);
    assert.throws(() => branchToChannelSlug(branch));
  }
});

test('maps core branches and hashes the original case-sensitive Git branch', () => {
  assert.deepEqual(['main', 'dev', 'EXP'].map(branchToChannelSlug), ['main', 'dev', 'exp']);
  for (const [branch, stem] of [
    ['Feature/A_b.c', 'feature-a-b-c'],
    ['_leading', 'leading'],
    ['_', 'branch'],
    ['a'.repeat(100), 'a'.repeat(36)],
  ]) {
    const suffix = createHash('sha256').update(branch).digest('hex').slice(0, 8);
    assert.equal(branchToChannelSlug(branch), `${stem}-${suffix}`);
  }
  assert.notEqual(branchToChannelSlug('feature/a'), branchToChannelSlug('Feature/a'));
});
