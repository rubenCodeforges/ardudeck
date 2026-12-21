/** Plan name as typed (any script, spaces kept); only characters file systems refuse are replaced. */
export function fileNameFromTitle(name: string, fallback: string): string {
  const safe = name
    .replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '_')
    .replace(/\s+/g, ' ')
    .replace(/^[\s.]+|[\s.]+$/g, '')
    .slice(0, 120);
  return safe || fallback;
}
