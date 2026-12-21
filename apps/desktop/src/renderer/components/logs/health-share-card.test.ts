import { describe, expect, it } from 'vitest';
import { buildForumSummary, safeShareFileName, type ShareableLog } from './health-share-card';

function makeLog(overrides?: Partial<ShareableLog>): ShareableLog {
  return {
    format: 'bin',
    metadata: {
      firmwareString: 'ArduCopter V4.5.7',
      vehicleType: 'copter',
      firmwareVersion: '4.5.7',
    },
    timeRange: { startUs: 0, endUs: 252_000_000 },
    messageTypes: ['GPS', 'VIBE', 'BAT', 'ATT'],
    messages: {},
    ...overrides,
  };
}

describe('health-share-card', () => {
  it('sanitizes download filenames cleanly across posix and windows paths', () => {
    expect(safeShareFileName('/tmp/00000142.BIN')).toBe('00000142-health-report.png');
    expect(safeShareFileName('C:\\logs\\crash (2).ulg')).toBe('crash-2-health-report.png');
    expect(safeShareFileName(null)).toBe('flight-log-health-report.png');
  });

  it('formats a forum summary with fails first and the viewer link', () => {
    const text = buildForumSummary({
      log: makeLog(),
      logPath: 'flight-42.bin',
      flightStats: { maxAlt: 32, maxSpd: 8.4, totalDist: 412, totalMah: 850, positionFound: true },
      healthResults: [
        { id: 'gps', name: 'GPS', status: 'pass', summary: '3D fix throughout (14 sats)', details: '' },
        { id: 'vibe', name: 'Vibration', status: 'fail', summary: 'Peak VibeX 48.2 m/s2 exceeds 30 m/s2', details: '' },
        { id: 'bat', name: 'Battery', status: 'warn', summary: 'Voltage sagged to 10.4 V under load', details: '' },
        { id: 'skip1', name: 'Skipped', status: 'skip', summary: 'No data', details: '' },
      ],
    });

    expect(text).toContain('Flight Health Report (ArduPilot)');
    expect(text).toContain('ArduCopter V4.5.7 | flight-42.bin | 4.2 min');
    expect(text).toContain('1 failed, 1 warnings, 1 passed');
    expect(text).toContain('https://ardudeck.com/log-viewer');
    expect(text).not.toContain('Skipped');
    expect(text).not.toMatch(/[–—]/);
    expect(text.indexOf('[FAIL] Vibration')).toBeLessThan(text.indexOf('[WARN] Battery'));
    expect(text.indexOf('[WARN] Battery')).toBeLessThan(text.indexOf('[PASS] GPS'));
  });

  it('omits file name when includeFileName is false', () => {
    const text = buildForumSummary({
      log: makeLog({ format: 'ulog' }),
      logPath: 'secret-site-test.ulg',
      flightStats: null,
      healthResults: [],
      includeFileName: false,
    });
    expect(text).toContain('Flight Health Report (PX4 ULog)');
    expect(text).not.toContain('secret-site-test');
  });
});
