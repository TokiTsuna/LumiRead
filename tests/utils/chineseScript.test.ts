import test from 'node:test';
import assert from 'node:assert/strict';
import { convertScript } from '@/utils/chineseScript';

test('最长词组保留皇后并区分乾湿、干部与软件，UTF-16 偏移稳定', () => {
  const simplified = '🙂皇后后来用软件记录干湿，干部保持干燥。';
  const traditional = '🙂皇后後來用軟體記錄乾濕，幹部保持乾燥。';
  assert.equal(convertScript(simplified, 's2t'), traditional);
  assert.equal(convertScript(traditional, 't2s'), simplified);
  assert.equal(convertScript(traditional, 's2t'), traditional);
  assert.equal(simplified.length, traditional.length);
});
