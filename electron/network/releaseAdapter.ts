import { UPDATE_REPOSITORY } from '../../shared/updateContract';
import type { PluginNetworkAdapter } from './bridge';

const releaseApi = `https://api.github.com/repos/${UPDATE_REPOSITORY}/releases?per_page=30`;
const releasePage = `https://github.com/${UPDATE_REPOSITORY}/releases/tag/`;
const versionPattern =
  /^v?(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/;

function compareVersions(left: RegExpExecArray, right: RegExpExecArray): number {
  for (const index of [1, 2, 3]) {
    const difference = Number(left[index]) - Number(right[index]);
    if (difference) return difference;
  }
  if (!left[4] || !right[4]) return Number(!left[4]) - Number(!right[4]);
  const a = left[4].split('.');
  const b = right[4].split('.');
  for (let i = 0; i < Math.min(a.length, b.length); i++) {
    if (a[i] === b[i]) continue;
    if (/^\d+$/.test(a[i])) {
      if (!/^\d+$/.test(b[i])) return -1;
      if (a[i].length !== b[i].length) return a[i].length - b[i].length;
    } else if (/^\d+$/.test(b[i])) return 1;
    return a[i] > b[i] ? 1 : -1;
  }
  return a.length - b.length;
}

export function createReleaseAdapter(current: string): PluginNetworkAdapter {
  return {
    allowsUrl: url => url.href === releaseApi,
    prepare: () => ({ url: new URL(releaseApi), accept: 'application/vnd.github+json' }),
    decode(bytes) {
      const releases: unknown = JSON.parse(new TextDecoder().decode(bytes));
      if (!Array.isArray(releases) || releases.length > 30) throw new Error('Invalid releases');
      let best = versionPattern.exec(current);
      if (!best) throw new Error('Invalid app version');
      const allowPrerelease = Boolean(best[4]);
      let result: { kind: 'release'; tag: string; notes: string; url: string } | undefined;
      for (const release of releases) {
        if (
          release?.draft !== false ||
          typeof release.prerelease !== 'boolean' ||
          typeof release.tag_name !== 'string' ||
          release.tag_name.length > 128 ||
          (!allowPrerelease && release.prerelease)
        )
          continue;
        const tag: string = release.tag_name;
        const version = versionPattern.exec(tag);
        if (!version || (!allowPrerelease && version[4]) || compareVersions(version, best) <= 0)
          continue;
        best = version;
        result = {
          kind: 'release',
          tag,
          notes: typeof release.body === 'string' ? release.body.slice(0, 32_000) : '',
          url: releasePage + encodeURIComponent(tag),
        };
      }
      return result ?? { kind: 'ack' };
    },
  };
}
