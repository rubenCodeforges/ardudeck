import { describe, expect, it } from 'vitest';
import { boardPort } from './ap-board-uarts';

describe('boardPort', () => {
  it('names the sockets of a Pixhawk', () => {
    expect(boardPort('Pixhawk6C', 2)).toMatchObject({ name: 'TELEM2', socket: true });
    expect(boardPort(undefined, 1)).toMatchObject({ name: 'TELEM1' });
  });
  it('names the pads of a board with numbered UARTs', () => {
    expect(boardPort('MatekH743', 1)).toMatchObject({ name: 'UART7', tx: 'T7', rx: 'R7', socket: false });
    expect(boardPort('MicoAir743', 5)).toMatchObject({ name: 'UART6', tx: 'TX6' });
  });
  it('leaves out ports that are not on the board, or only USB', () => {
    expect(boardPort('KakuteH7', 5)).toBeNull();
    expect(boardPort('Pixhawk6C', 7)).toBeNull();
  });
  it('does not guess for an unknown board', () => { expect(boardPort('SomethingNew', 2)?.name).toBeNull(); });
});
