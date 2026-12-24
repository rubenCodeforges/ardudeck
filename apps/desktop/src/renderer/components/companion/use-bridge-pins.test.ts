import { describe, expect, it } from 'vitest';
import { pinsStep } from './use-bridge-pins';

const unset = { gpio_tx: 0, gpio_rx: 0 };
describe('pinsStep', () => {
  it('sets the pins of a fresh board', () => { expect(pinsStep({ esp_chip_model: 1 }, unset, { chip: 'ESP32' })).toBe('set'); });
  it('keeps pins that are already chosen', () => { expect(pinsStep({ esp_chip_model: 1 }, { gpio_tx: 4, gpio_rx: 5 }, { chip: 'ESP32' })).toBe('done'); });
  it('never writes the pins of another chip', () => { expect(pinsStep({ esp_chip_model: 5 }, unset, { chip: 'ESP32' })).toBe('manual'); });
  it('leaves other firmware alone', () => { expect(pinsStep({ esp_chip_model: 1, firmware: 'ardudeck-bridge' }, unset, { chip: 'ESP32' })).toBe('manual'); });
});
