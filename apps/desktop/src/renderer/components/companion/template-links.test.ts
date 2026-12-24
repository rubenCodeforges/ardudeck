import { describe, expect, it } from 'vitest';
import en from '../../../shared/i18n/locales/en/companion.json';
import { COMPANION_TEMPLATES } from './companion-templates';
import { TEMPLATE_LINKS, connectOptions } from './template-links';

describe('every template', () => {
  it.each(COMPANION_TEMPLATES.map((t) => [t.id, t] as const))('%s has wiring for each board and an existing note', (id, t) => {
    const link = TEMPLATE_LINKS[id]!;
    expect(link).toBeDefined();
    if (link.ways.includes('uart')) for (const v of t.boardVariants) expect(link.pins?.[v] ?? link.pins?.['*']).toBeDefined();
    if (link.note) expect(en.link.note).toHaveProperty(link.note);
    expect(!!(link.udp || link.tcp || link.note)).toBe(true);
  });
});

it('only listens where the board sends to everybody', () => {
  expect(connectOptions('udp', { udp: 'listen' }, '')).toMatchObject({ udpMode: 'listen', udpPort: 14550 });
  expect(connectOptions('udp', { udp: 'client' }, '192.168.4.1')).toMatchObject({ udpMode: 'client', udpRemoteHost: '192.168.4.1', udpRemotePort: 14550 });
});
