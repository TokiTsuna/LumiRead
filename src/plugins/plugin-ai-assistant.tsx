import { lazy, Suspense } from 'react';
import type { LumiPluginModule, PluginSelectionProps } from './registry';
import type { PluginPermissionManifest } from '../../shared/pluginManifest';

const Selection = lazy(() =>
  import('./plugin-ai-selection').then(module => ({ default: module.PluginAiSelection })),
);
const Inspector = lazy(() =>
  import('./plugin-ai-inspector').then(module => ({ default: module.PluginAiInspector })),
);

export function createAiAssistant(manifest: PluginPermissionManifest): LumiPluginModule {
  return {
    manifest,
    activate(host) {
      const id = manifest.pluginId;
      const summary = { id, label: `章节摘要 · ${manifest.displayName}`, operationId: 'summarize' };
      host.register('selectionActions', {
        id,
        label: `解释 · ${manifest.displayName}`,
        operationId: 'explain',
        SelectionPanel: (props: PluginSelectionProps) => (
          <Suspense fallback={null}>
            <Selection {...props} host={host} />
          </Suspense>
        ),
      });
      host.register('inspectorPanels', {
        id,
        label: summary.label,
        Panel: () => (
          <Suspense fallback={<p role="status">正在加载 AI 助手…</p>}>
            <Inspector host={host} />
          </Suspense>
        ),
      });
      host.register('commands', summary);
      host.register('headerMenu', summary);
    },
    deactivate() {},
  };
}
