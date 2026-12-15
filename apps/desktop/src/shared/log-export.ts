export const LOG_EXPORT_FORMAT = 'ardudeck-log';
export const LOG_EXPORT_VERSION = 1;

export type LogExportSource = 'app' | 'fc';

export interface LogExportEntry {
  time: string;
  level: string;
  text: string;
  details?: string;
  severity?: number;
  count?: number;
}

export interface LogExportVehicle {
  firmware: string;
  vehicleType: string | null;
  systemId: number | null;
}

/** What the renderer hands to main; main adds exportedAt and the app block. */
export interface LogExportRequest {
  source: LogExportSource;
  vehicle: LogExportVehicle | null;
  entries: LogExportEntry[];
}

export type PrivacyRuleId = 'coordinates' | 'homePaths' | 'ipAddresses' | 'hardwareAddresses' | 'emails' | 'passwords' | 'serials';

/** Order matters: secrets first so their values never reach the looser number rules. */
const PRIVACY_RULES: Array<{ id: PrivacyRuleId; pattern: RegExp; replacement: string }> = [
  { id: 'passwords', pattern: /(?<=[?&](?:k|token|key|access_token|name)=)[^&\s#"']+/gi, replacement: '[TOKEN_REMOVED]' },
  { id: 'passwords', pattern: /(?<=ADPAIR1 TOKEN )\S+/g, replacement: '[TOKEN_REMOVED]' },
  { id: 'passwords', pattern: /(?<=signing key set:\s*)\S+/gi, replacement: '[KEY_REMOVED]' },
  { id: 'passwords', pattern: /\bBearer\s+\S+/g, replacement: 'Bearer [TOKEN_REMOVED]' },
  { id: 'passwords', pattern: /\b(?:sk-ant-|sk-|ghp_|gho_|github_pat_|AIza|xox[bpas]-)[\w-]{8,}/g, replacement: '[KEY_REMOVED]' },
  { id: 'passwords', pattern: /(?<=\b(?:password|passwd|pwd|psk|wpa|token|api[_-]?key|secret)\b"?\s*[:=]\s*["']?)[^\s"',&}]+/gi, replacement: '[PASSWORD_REMOVED]' },
  { id: 'homePaths', pattern: /\/Users\/[^/\s]+/g, replacement: '~' },
  { id: 'homePaths', pattern: /\/home\/[^/\s]+/g, replacement: '~' },
  { id: 'homePaths', pattern: /[A-Z]:\\Users\\[^\\\s]+/gi, replacement: '~' },
  { id: 'homePaths', pattern: /\/data\/user\/\d+\/[^/\s]+/g, replacement: '~' },
  { id: 'homePaths', pattern: /\/var\/mobile\/Containers\/Data\/Application\/[^/\s]+/g, replacement: '~' },
  { id: 'homePaths', pattern: /\/storage\/emulated\/\d+/g, replacement: '~' },
  { id: 'emails', pattern: /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g, replacement: '[EMAIL_REMOVED]' },
  { id: 'serials', pattern: /(?<=\b(?:serial|uid|board_uid|uuid)\b"?\s*(?:no\.?|number)?\s*[:=]?\s*["']?)[A-Z0-9-]{8,}/gi, replacement: '[SERIAL_REMOVED]' },
  { id: 'hardwareAddresses', pattern: /\b(?:[0-9A-F]{2}[:-]){5}[0-9A-F]{2}\b/gi, replacement: '[MAC_REMOVED]' },
  { id: 'ipAddresses', pattern: /(?<![\w:])(?:(?:[0-9a-f]{1,4}:){3,7}[0-9a-f]{1,4}|(?:[0-9a-f]{1,4}:){1,6}:(?:[0-9a-f]{1,4}(?::[0-9a-f]{1,4})*)?)(?![\w:])/gi, replacement: '[IP_REMOVED]' },
  { id: 'ipAddresses', pattern: /\b(?!127\.|0\.0\.0\.0\b)(?:(?:25[0-5]|2[0-4]\d|1?\d?\d)\.){3}(?:25[0-5]|2[0-4]\d|1?\d?\d)\b/g, replacement: '[IP_REMOVED]' },
  { id: 'coordinates', pattern: /(?<=\b(?:lat|lon|lng|latitude|longitude)\b"?[^\d\n-]{0,20})-?\d+(?:\.\d+)?(?:\s*[,;/ ]\s*-?\d+(?:\.\d+)?)?/gi, replacement: '[COORD_REMOVED]' },
  { id: 'coordinates', pattern: /(?<=\b(?:home|position|location)\b"?[^\d\n-]{0,20})-?(?:\d{1,3}\.\d{4,}|\d{7,10})\b(?:\s*[,;/ ]\s*-?(?:\d{1,3}\.\d+|\d{7,10})\b)?/gi, replacement: '[COORD_REMOVED]' },
  { id: 'coordinates', pattern: /(?<=\b[xy]"?\s*[:=]\s*)-?\d{7,10}\b/g, replacement: '[COORD_REMOVED]' },
  { id: 'coordinates', pattern: /\b\d{1,2}[C-HJ-NP-X]\s?[A-HJ-NP-Z]{2}\s?\d{2,5}\s?\d{2,5}\b/g, replacement: '[COORD_REMOVED]' },
  { id: 'coordinates', pattern: /-?\b\d{1,3}\.\d{4,}\s*[,;/ ]\s*-?\d{1,3}\.\d{4,}\b/g, replacement: '[COORD_REMOVED]' },
];

export const PRIVACY_RULE_IDS: PrivacyRuleId[] = ['coordinates', 'homePaths', 'ipAddresses', 'hardwareAddresses', 'emails', 'passwords', 'serials'];

export function emptyPrivacyCounts(): Record<PrivacyRuleId, number> {
  return { coordinates: 0, homePaths: 0, ipAddresses: 0, hardwareAddresses: 0, emails: 0, passwords: 0, serials: 0 };
}

function scrub(text: string, counts: Record<PrivacyRuleId, number>): string {
  let out = text;
  for (const rule of PRIVACY_RULES) {
    out = out.replace(rule.pattern, () => {
      counts[rule.id]++;
      return rule.replacement;
    });
  }
  return out;
}

/** Removes locations, home folder names, addresses and secrets from every entry and counts what was removed. */
export function scrubEntries(entries: LogExportEntry[]): { entries: LogExportEntry[]; counts: Record<PrivacyRuleId, number> } {
  const counts = emptyPrivacyCounts();
  const out = entries.map((e) => ({
    ...e,
    text: scrub(e.text, counts),
    ...(e.details !== undefined ? { details: scrub(e.details, counts) } : {}),
  }));
  return { entries: out, counts };
}

function pad(n: number): string {
  return String(n).padStart(2, '0');
}

export function logExportFileName(source: LogExportSource, at: Date): string {
  const d = `${at.getFullYear()}${pad(at.getMonth() + 1)}${pad(at.getDate())}`;
  const t = `${pad(at.getHours())}${pad(at.getMinutes())}${pad(at.getSeconds())}`;
  return `ardudeck-${source}-log-${d}-${t}.json`;
}
