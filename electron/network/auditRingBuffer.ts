import type { PluginAuditEntry } from '../../shared/pluginPolicyContract';

export class AuditRingBuffer {
  private readonly entries = new Array<PluginAuditEntry | undefined>(256);
  private cursor = 0;

  add(entry: PluginAuditEntry): void {
    this.entries[this.cursor % this.entries.length] = { ...entry };
    this.cursor++;
  }

  snapshot(): PluginAuditEntry[] {
    const result: PluginAuditEntry[] = [];
    for (
      let index = this.cursor - 1;
      index >= Math.max(0, this.cursor - this.entries.length);
      index--
    ) {
      const entry = this.entries[index % this.entries.length];
      if (entry) result.push({ ...entry });
    }
    return result;
  }
}
