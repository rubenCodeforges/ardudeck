import { expect, it } from 'vitest';
import { firmwareOf } from './board-firmware';
it('knows each firmware by its line', () => {
  expect(firmwareOf('#AD {"fw":"ardudeck-cockpit","ver":"1.0.0","chip":"ESP32-D0WD-V3","mac":"AA:BB","name":"Jet"}\r')).toMatchObject({ fw: 'cockpit', ver: '1.0.0', chip: 'ESP32-D0WD-V3', mac: 'aa:bb', name: 'Jet' });
  expect(firmwareOf('#AD {"fw":"ardudeck-bridge","ver":"1.2"}')).toMatchObject({ fw: 'bridge', ver: '1.2' });
  expect(firmwareOf('#BRIDGE ver=1.1 ip=192.168.4.1 tx=17 rx=16 pass= ssid=My Plane')).toEqual({ fw: 'bridge', ver: '1.1', ip: '192.168.4.1', ssid: 'My Plane' });
  expect(firmwareOf('I (312) app_init: Project name:     db_esp32')).toEqual({ fw: 'dronebridge' });
});
it('claims nothing for other lines', () => { for (const l of ['#AD OK', '#AD {"fw":"other"}', '#AD {cut', 'ets Jun  8 2016 00:22:57', '']) expect(firmwareOf(l)).toBeNull(); });
