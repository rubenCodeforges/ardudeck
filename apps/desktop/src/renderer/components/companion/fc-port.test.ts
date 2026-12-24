import { describe, expect, it } from 'vitest';
import { fcPorts, portWrites } from './fc-port';

const from = (p: Record<string, number>) => (name: string) => p[name];

describe('portWrites', () => {
  it('ArduPilot stores the rate in thousands', () => {
    expect(portWrites('ardupilot', '2', 57600, from({}))).toEqual([{ name: 'SERIAL2_PROTOCOL', value: 2 }, { name: 'SERIAL2_BAUD', value: 57 }]);
    expect(portWrites('ardupilot', '4', 921600, from({}))[1]).toEqual({ name: 'SERIAL4_BAUD', value: 921 });
  });
  it('leaves the rate alone for a board that finds it', () => {
    expect(portWrites('ardupilot', '1', null, from({}))).toEqual([{ name: 'SERIAL1_PROTOCOL', value: 2 }]);
  });
  it('PX4 reuses the instance already on the port', () => {
    expect(portWrites('px4', 'TEL2', 57600, from({ MAV_0_CONFIG: 101, MAV_1_CONFIG: 0, MAV_2_CONFIG: 102 }))[0]).toEqual({ name: 'MAV_2_CONFIG', value: 102 });
  });
  it('PX4 takes a free instance and never the radio on TELEM 1', () => {
    expect(portWrites('px4', 'TEL2', 57600, from({ MAV_0_CONFIG: 101, MAV_1_CONFIG: 103, MAV_2_CONFIG: 0 }))).toEqual([{ name: 'MAV_2_CONFIG', value: 102 }, { name: 'SER_TEL2_BAUD', value: 57600 }]);
  });
  it('PX4 frees the port when ROS 2 has it', () => {
    expect(portWrites('px4', 'TEL2', null, from({ UXRCE_DDS_CFG: 102 }))).toEqual([{ name: 'UXRCE_DDS_CFG', value: 0 }, { name: 'MAV_1_CONFIG', value: 102 }]);
  });
});

it('offers only the ports the vehicle has', () => {
  expect(fcPorts('ardupilot', (n) => ['SERIAL1_PROTOCOL', 'SERIAL2_PROTOCOL', 'SERIAL6_PROTOCOL'].includes(n)).map((p) => p.id)).toEqual(['1', '2', '6']);
});

it('names ports as the board prints them', () => {
  expect(fcPorts('ardupilot', null)[1]).toMatchObject({ label: 'TELEM2 (SERIAL2)', print: 'TELEM2' });
  expect(fcPorts('ardupilot', () => true, 'MatekH743')[0]).toMatchObject({ label: 'UART7 (SERIAL1)', tx: 'T7', socket: false });
  expect(fcPorts('px4', null)[1]).toMatchObject({ label: 'TELEM2', print: 'TELEM2' });
});
