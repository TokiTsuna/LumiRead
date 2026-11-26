import assert from 'node:assert/strict';
import test from 'node:test';
import { installBionicHighlight } from '@/utils/bionicHighlight';
import { createTextDecorationLayer } from '@/utils/domHighlights';
import { installDomGlobals } from '../helpers/jsdom';

const NAME = 'lumi-bionic';

function textNodes(root: HTMLElement): Node[] {
  const walker = root.ownerDocument.createTreeWalker(root, 4);
  const nodes: Node[] = [];
  while (walker.nextNode()) nodes.push(walker.currentNode);
  return nodes;
}

test('仿生强调跨正文节点设置词首 Range，保留 Text 节点、Highlight 和选区偏移', async () => {
  const env = await installDomGlobals({ globals: false });
  const registry = new Map<string, Set<Range>>();
  env.patch(env.window, { CSS: { highlights: registry }, Highlight: Set });
  const article = env.document.createElement('article');
  article.innerHTML = '<p>Read<em>ing</em> focus 中文阅读。</p><pre>protected</pre>';
  env.document.body.append(article);
  const layer = createTextDecorationLayer(article);
  layer.update([{ id: 'h', bookId: 'book', text: 'eading focus', color: 'green', createdAt: 1 }]);

  const marks = [...article.querySelectorAll('mark[data-highlight-id]')];
  const nodes = textNodes(article);
  const selection = env.document.createRange();
  selection.setStart(nodes[0], 0);
  selection.setEnd(marks[1].firstChild!, 3);
  assert.deepEqual(layer.resolveDomRange(selection), {
    startOffset: 0,
    endOffset: 7,
    text: 'Reading',
  });

  try {
    const dispose = installBionicHighlight(article, 'markdown');
    const ranges = () => [...registry.get(NAME)!].map(range => range.toString());
    assert.deepEqual(ranges(), ['R', 'ea', 'fo', '中', '阅']);
    assert.deepEqual(textNodes(article), nodes);
    assert.deepEqual([...article.querySelectorAll('mark[data-highlight-id]')], marks);
    assert.equal(marks.map(mark => mark.textContent).join(''), 'eading focus');
    assert.deepEqual(layer.resolveDomRange(selection), {
      startOffset: 0,
      endOffset: 7,
      text: 'Reading',
    });

    const previous = registry.get(NAME);
    layer.update([], 'Reading');
    assert.notEqual(registry.get(NAME), previous);
    assert.deepEqual(ranges(), ['Rea', 'fo', '中', '阅']);
    const first = [...registry.get(NAME)!][0];
    assert.deepEqual(layer.resolveDomRange(first), { startOffset: 0, endOffset: 3, text: 'Rea' });

    dispose();
    assert.equal(registry.has(NAME), false);
    layer.clear();
    assert.equal(registry.has(NAME), false);
  } finally {
    env.restore();
  }
});

test('CSS Custom Highlight API 缺失时正文保持原样', async () => {
  const env = await installDomGlobals({ globals: false });
  try {
    const article = env.document.createElement('article');
    article.innerHTML = '<p>Reading 中文</p>';
    const before = article.innerHTML;
    installBionicHighlight(article, 'epub')();
    assert.equal(article.innerHTML, before);
  } finally {
    env.restore();
  }
});
