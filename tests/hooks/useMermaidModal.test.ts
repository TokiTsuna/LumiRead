import assert from 'node:assert/strict';
import test from 'node:test';
import { useMermaidModal } from '@/hooks/useMermaidModal';
import { renderHookWithAct } from '../helpers/renderHook';

test('useMermaidModal 保存图表 SVG 和源码，再次打开替换图表，关闭清空状态', async () => {
  const hook = await renderHookWithAct(useMermaidModal);
  try {
    assert.equal(hook.result.current.modalDiagram, null);
    await hook.act(() =>
      hook.result.current.openMermaidModal('<svg><text>A</text></svg>', 'graph TD; A-->B'),
    );
    assert.deepEqual(hook.result.current.modalDiagram, {
      isOpen: true,
      svgHtml: '<svg><text>A</text></svg>',
      code: 'graph TD; A-->B',
    });
    await hook.act(() =>
      hook.result.current.openMermaidModal('<svg><text>C</text></svg>', 'graph TD; C-->D'),
    );
    assert.deepEqual(hook.result.current.modalDiagram, {
      isOpen: true,
      svgHtml: '<svg><text>C</text></svg>',
      code: 'graph TD; C-->D',
    });
    await hook.act(() => hook.result.current.closeMermaidModal());
    assert.equal(hook.result.current.modalDiagram, null);
  } finally {
    await hook.close();
  }
});
