/** What an ESP32 on USB says it runs. */
export interface BoardFirmware { fw: 'cockpit' | 'display' | 'bridge' | 'dronebridge' | 'doom'; ver?: string; chip?: string; mac?: string; name?: string; ip?: string; ssid?: string }

const OURS: Record<string, BoardFirmware['fw']> = { 'ardudeck-cockpit': 'cockpit', 'ardudeck-display': 'display', 'ardudeck-bridge': 'bridge', 'ardudeck-doom': 'doom' };

/** Reads one line a board wrote: the answer to #AD HELLO, the bridge's own announcement or DroneBridge's boot log. */
export function firmwareOf(line: string): BoardFirmware | null {
  const body = /^#AD (\{.*\})\s*$/.exec(line.trim())?.[1];
  if (body) {
    try {
      const h = JSON.parse(body) as Record<string, unknown>; const fw = OURS[String(h.fw)]; const text = (k: string) => (typeof h[k] === 'string' && h[k] ? (h[k] as string) : undefined);
      return fw ? { fw, ver: text('ver'), chip: text('chip'), mac: text('mac')?.toLowerCase(), name: text('name'), ip: text('ip'), ssid: text('ssid') } : null;
    } catch { return null; }
  }
  const bridge = /#BRIDGE ver=(\S+) ip=(\S+) .*?ssid=(.+?)\s*$/.exec(line);
  if (bridge) return { fw: 'bridge', ver: bridge[1], ip: bridge[2], ssid: bridge[3] };
  return /\bDB_ESP32\b|Project name:\s+db_esp32/i.test(line) ? { fw: 'dronebridge' } : null;
}
