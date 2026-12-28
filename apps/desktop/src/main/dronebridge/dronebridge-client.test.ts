import { describe, it, expect, vi, afterEach } from 'vitest';
import { getStats } from './dronebridge-client.js';

function statsResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('getStats', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('fills in list fields that some firmware builds omit from /api/system/stats', async () => {
    // A bridge at e.g. 192.168.1.16 answers without connected_sta/udp_clients.
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        statsResponse({
          read_bytes: 1234,
          serial_dec_mav_msgs: 7,
          tcp_connected: 1,
          udp_connected: 0,
          current_client_ip: '',
          esp_rssi: -55,
        }),
      ),
    );

    const stats = await getStats('192.168.1.16');

    expect(stats.connected_sta).toEqual([]);
    expect(stats.udp_clients).toEqual([]);
    expect(stats.read_bytes).toBe(1234);
    expect(stats.esp_rssi).toBe(-55);
  });

  it('passes a complete response through unchanged', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        statsResponse({
          read_bytes: 10,
          serial_dec_mav_msgs: 1,
          tcp_connected: 0,
          udp_connected: 2,
          udp_clients: ['192.168.1.5:14550'],
          current_client_ip: '192.168.1.5',
          esp_rssi: -40,
          connected_sta: [{ sta_mac: 'aa:bb:cc:dd:ee:ff', sta_rssi: -60 }],
        }),
      ),
    );

    const stats = await getStats('192.168.1.16');

    expect(stats.udp_clients).toEqual(['192.168.1.5:14550']);
    expect(stats.connected_sta).toEqual([{ sta_mac: 'aa:bb:cc:dd:ee:ff', sta_rssi: -60 }]);
  });
});