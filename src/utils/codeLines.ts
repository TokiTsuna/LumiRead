export function countCodeLines(source: string): number {
  let count = 1;
  // A terminal newline ends the last rendered line without starting another line box.
  for (
    let offset = source.indexOf('\n');
    offset !== -1 && offset < source.length - 1;
    offset = source.indexOf('\n', offset + 1)
  ) {
    count++;
  }
  return count;
}
