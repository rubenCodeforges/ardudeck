import { expect, it } from 'vitest';
import { screenStep } from './use-bridge-screen';

it('turns the screen on once, and only on our own bridge', () => {
  expect(screenStep({ firmware: 'ardudeck-bridge' }, { ardudeck: { screen: false } })).toBe('set');
  expect(screenStep({ firmware: 'ardudeck-bridge' }, { ardudeck: { screen: true } })).toBe('done');
  expect(screenStep({}, { ardudeck: { screen: false } })).toBe('other');
  expect(screenStep({ firmware: 'ardudeck-bridge' }, {})).toBe('other');
});
