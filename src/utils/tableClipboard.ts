function readCell(cell: HTMLTableCellElement): string {
  return (cell.textContent ?? '').replace(/[\r\n\t]+/g, ' ').trim();
}

function markdownRow(cells: readonly string[]): string {
  return `| ${cells.join(' | ')} |`;
}

function alignmentMarker(cell: HTMLTableCellElement): string {
  const alignment = cell.dataset.align ?? cell.getAttribute('align');
  switch (alignment) {
    case 'left':
      return ':---';
    case 'center':
      return ':---:';
    case 'right':
      return '---:';
    default:
      return '---';
  }
}

export function formatTableForClipboard(
  table: HTMLTableElement,
  format: 'markdown' | 'tsv',
): string {
  const rows = Array.from(table.rows);
  if (!rows[0]?.cells.length) return '';
  const cells = rows.map(row => Array.from(row.cells, readCell));
  if (format === 'tsv') return cells.map(row => row.join('\t')).join('\n');

  const lines = cells.map(row =>
    markdownRow(row.map(text => text.replace(/&/g, '&amp;').replace(/[\\|`*_[\]~<>]/g, '\\$&'))),
  );
  lines.splice(1, 0, markdownRow(Array.from(rows[0].cells, alignmentMarker)));
  return lines.join('\n');
}
