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

test('扩展一对多歧义短语精确转换并保持双向与 UTF-16 长度不变', () => {
  const simplified =
    '以后皇后白发出发，看手表代表山谷与谷物、台风与舞台、白云与不知所云、北斗与战斗，其余游刃有余。';
  const traditional =
    '以後皇后白髮出發，看手錶代表山谷與穀物、颱風與舞台、白雲與不知所云、北斗與戰鬥，其餘游刃有餘。';
  assert.equal(convertScript(simplified, 's2t'), traditional);
  assert.equal(convertScript(traditional, 't2s'), simplified);
  assert.equal(simplified.length, traditional.length);
});
