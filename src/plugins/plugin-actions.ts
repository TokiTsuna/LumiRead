import type { LumiPluginModule } from '@/plugins/registry';
import type { PluginPermissionManifest } from '../../shared/pluginManifest';

export function createActionPlugin(manifest: PluginPermissionManifest): LumiPluginModule {
  return {
    manifest,
    activate(host) {
      const [operation] = manifest.operations;
      const action = {
        id: manifest.pluginId,
        label: manifest.displayName,
        operationId: operation.id,
        config: host.config,
        request: (
          input: Parameters<typeof host.network.request>[0]['input'],
          signal?: AbortSignal,
        ) => host.network.request({ operationId: operation.id, input }, signal),
      };
      if (
        operation.capability === 'aboutActions' ||
        operation.capability === 'shelfImportActions'
      ) {
        host.register(operation.capability, action);
      }
    },
    deactivate() {},
  };
}
