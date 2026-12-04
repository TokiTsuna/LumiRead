import type { PluginPolicyStore } from './policyStore';
import type { PluginNetworkAdapter } from './bridge';

export async function getNetworkAdapter(
  policy: PluginPolicyStore,
  id: string,
  operation: string,
  version: string,
): Promise<PluginNetworkAdapter | undefined> {
  const grant = policy.getGrant(id);
  if (!grant) return undefined;
  if (id === 'web-clipper') return (await import('./clipAdapter')).createClipAdapter();
  if (id === 'update-checker')
    return (await import('./releaseAdapter')).createReleaseAdapter(version);
  if (id.startsWith('ai-assistant') || grant.package?.adapterId === 'ai') {
    return (await import('./aiAdapter')).createAiAdapter(grant.config, operation);
  }
  if (
    id === 'highlight-push' ||
    id.startsWith('highlight-push-') ||
    grant.package?.adapterId === 'webhook'
  ) {
    return (await import('./pushAdapter')).createPushAdapter(id, grant.config, grant.package);
  }
}
