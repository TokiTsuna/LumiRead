import { lazy, Suspense, useState } from 'react';
import { usePluginSlot } from '@/plugins/registry';

const WebClipper = lazy(() =>
  import('@/plugins/plugin-web-clipper').then(module => ({ default: module.PluginWebClipper })),
);

export function useShelfImportActions() {
  const imports = usePluginSlot('shelfImportActions');
  const [selectedId, setSelectedId] = useState<string>();
  const selected = imports.find(({ item }) => item.id === selectedId);
  if (selectedId && !selected) setSelectedId(undefined);
  return {
    items: imports.map(({ item }) => ({
      id: item.id,
      label: item.label,
      onSelect: () => setSelectedId(item.id),
    })),
    dialog: selected ? (
      <Suspense fallback={null}>
        <WebClipper
          key={selected.generation}
          action={selected.item}
          onClose={() => setSelectedId(undefined)}
        />
      </Suspense>
    ) : null,
  };
}
