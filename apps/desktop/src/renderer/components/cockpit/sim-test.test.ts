import { beforeEach, expect, it, vi } from 'vitest';

const link = { connectionState: { isConnected: false }, connect: vi.fn(), disconnect: vi.fn() }; const sitl = { isRunning: false, isStarting: false, binaryInfo: { exists: true }, lastError: null as string | null, checkStatus: vi.fn(), checkBinary: vi.fn(), download: vi.fn(), start: vi.fn(), stop: vi.fn() };
const heard: ((s: typeof link, was: typeof link) => void)[] = [];
vi.mock('../../stores/connection-store', () => ({ useConnectionStore: { getState: () => link, subscribe: (f: never) => heard.push(f) } }));
vi.mock('../../stores/ardupilot-sitl-store', () => ({ useArduPilotSitlStore: { getState: () => sitl } }));
const kit = { source: 'fc' }; const ensureForward = vi.fn(async (_ip: string, _port?: number) => true); const dropForward = vi.fn(async (_ip: string) => undefined); const detect = vi.fn(async (): Promise<{ ip: string } | null> => ({ ip: '192.168.4.1' }));
vi.mock('../../stores/cockpit-store', () => ({ useCockpitStore: { getState: () => ({ kit }), subscribe: () => undefined } }));
vi.mock('../instrument-displays/display-api', () => ({ ensureForward: (ip: string, port?: number) => ensureForward(ip, port), dropForward: (ip: string) => dropForward(ip) }));
vi.stubGlobal('window', { electronAPI: { dronebridgeDetect: () => detect() } });
const { startSimTest, stopSimTest, useSimTest } = await import('./sim-test');

beforeEach(() => {
  vi.useRealTimers(); vi.clearAllMocks(); vi.useFakeTimers({ shouldAdvanceTime: true, advanceTimeDelta: 20 }); Object.assign(sitl, { isRunning: false, isStarting: false, lastError: null }); link.connectionState = { isConnected: false }; useSimTest.setState({ state: 'off', error: '', own: { sitl: false, link: false }, bridge: undefined }); kit.source = 'fc';
  sitl.start.mockImplementation(async () => { sitl.isRunning = true; return true; }); sitl.stop.mockImplementation(async () => { sitl.isRunning = false; return true; });
  link.connect.mockImplementation(async () => { link.connectionState = { isConnected: true }; return true; }); link.disconnect.mockImplementation(async () => { link.connectionState = { isConnected: false }; });
});
it('starts the simulator, connects to it, and ends both', async () => {
  await startSimTest(); expect(useSimTest.getState().state).toBe('on'); expect(sitl.start).toHaveBeenCalledTimes(1);
  await stopSimTest(); expect(link.disconnect).toHaveBeenCalled(); expect(sitl.stop).toHaveBeenCalled(); expect(useSimTest.getState().state).toBe('off');
});
it('uses a running simulator and leaves it running', async () => {
  sitl.isRunning = true; await startSimTest(); expect(sitl.start).not.toHaveBeenCalled(); await stopSimTest(); expect(sitl.stop).not.toHaveBeenCalled(); expect(link.disconnect).toHaveBeenCalled();
});
it('uses a connected vehicle and never disconnects it', async () => {
  link.connectionState = { isConnected: true }; await startSimTest(); expect(useSimTest.getState().state).toBe('on'); await stopSimTest(); expect(link.disconnect).not.toHaveBeenCalled(); expect(sitl.start).not.toHaveBeenCalled();
});
it('stops the simulator it started when no connection comes up', async () => {
  link.connect.mockResolvedValue(false); const started = startSimTest(); await vi.advanceTimersByTimeAsync(60000); await started; expect(useSimTest.getState().state).toBe('failed'); expect(sitl.stop).toHaveBeenCalled();
}, 20000);
it('cancelled while the simulator starts, nothing is left running', async () => {
  let go = () => {}; sitl.start.mockImplementation(() => new Promise((r) => { go = () => { sitl.isRunning = true; r(true); }; })); const started = startSimTest(); await vi.waitFor(() => expect(sitl.start).toHaveBeenCalled()); await stopSimTest(); go(); await started;
  expect(sitl.isRunning).toBe(false); expect(link.connect).not.toHaveBeenCalled(); expect(useSimTest.getState()).toMatchObject({ state: 'off', own: { sitl: false } });
});
it('with a bridge on board, the bridge gets the data too, and no longer after the test', async () => {
  kit.source = 'bridge'; await startSimTest(); expect(ensureForward).toHaveBeenCalledWith('192.168.4.1', 14552); expect(useSimTest.getState().bridge).toBe('192.168.4.1'); await stopSimTest(); expect(dropForward).toHaveBeenCalledWith('192.168.4.1'); expect(useSimTest.getState().bridge).toBeUndefined();
});
it('says when no bridge answers, and keeps testing over USB', async () => { kit.source = 'bridge'; detect.mockResolvedValueOnce(null); await startSimTest(); expect(useSimTest.getState()).toMatchObject({ state: 'on', bridge: null }); expect(ensureForward).not.toHaveBeenCalled(); });
