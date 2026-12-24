import type { CockpitAsk, CockpitConfig, CockpitHello } from '../../shared/cockpit-types.js';
import { cockpitAnswers, hasUsbFeed, isUsbFeedPaused, serialCapture } from './display-link.js';

/** The last cockpit HELLO in what the board wrote. */
export function parseCockpitHello(text: string): CockpitHello | null {
  for (const line of text.split('\n').reverse()) {
    const body = /^#AD (\{.*\})\s*$/.exec(line.trim())?.[1];
    if (!body) continue;
    try {
      const hello = JSON.parse(body) as CockpitHello;
      if (hello.fw === 'ardudeck-cockpit') return { ...hello, mac: hello.mac?.toLowerCase() };
    } catch { /* cut line */ }
  }
  return null;
}

export async function cockpitHello(port: string, how?: CockpitAsk): Promise<CockpitHello | null> {
  if (how === 'heard') return cockpitAnswers.get(port) ?? null;
  if (how === 'open' && (isUsbFeedPaused(port) || !hasUsbFeed(port))) return null;
  const hello = parseCockpitHello((await serialCapture(port, '#AD HELLO')).text); if (hello) cockpitAnswers.set(port, hello); return hello;
}

async function command(port: string, line: string): Promise<{ ok: boolean; error?: string }> {
  const { text, error } = await serialCapture(port, line);
  if (/^#AD OK\s*$/m.test(text)) return { ok: true };
  return { ok: false, error: /^#AD ERR (.*)$/m.exec(text)?.[1]?.trim() ?? error };
}

export const cockpitSet = (port: string, config: Partial<CockpitConfig>) => command(port, `#AD SET ${JSON.stringify(config)}`);
/** Forgets the bridge and looks for one nearby. */
export const cockpitPair = (port: string) => command(port, '#AD PAIR');
export const cockpitIdentify = (port: string) => command(port, '#AD IDENTIFY');
