import type { LumiPluginModule } from '@/plugins/registry';
import type { PluginPermissionManifest } from '../../shared/pluginManifest';

export function createHighlightPush(manifest: PluginPermissionManifest): LumiPluginModule {
  return {
    manifest,
    activate(host) {
      host.register('highlightPushTargets', {
        id: manifest.pluginId,
        label: manifest.displayName,
        operationId: 'push',
        config: host.config,
        push: host.network.push,
      });
    },
    deactivate() {},
  };
}
