// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';

const COLD_IMPORT_TIMEOUT_MS = 30_000;
let accept = true;
const asked: Array<{ name: string; lines: { label: string; detail: string }[] }> = [];

vi.mock('../modules/module-proposal-registry', () => ({
  proposeWorkspace: vi.fn(async (_slug: string, _from: string, p: { name: string; lines: { label: string; detail: string }[] }) => {
    asked.push(p);
    return { accepted: accept };
  }),
}));

async function load() {
  vi.resetModules();
  const tools = await import('./workspace-tools');
  const { useMapInstrumentsStore } = await import('../stores/map-instruments-store');
  const { useActionButtonsStore } = await import('../components/map/instruments/ActionButtonsInstrument');
  return { tools, useMapInstrumentsStore, useActionButtonsStore };
}

describe('workspace tools', { timeout: COLD_IMPORT_TIMEOUT_MS }, () => {
  beforeEach(() => {
    localStorage.clear();
    accept = true;
    asked.length = 0;
  });

  it('lists every instrument with its variants', async () => {
    const { tools } = await load();
    const list = tools.listInstruments().instruments;
    const battery = list.find((i) => i.id === 'battery');
    expect(battery?.variants).toContain('analog');
    expect(battery?.variants).toContain('used');
  });

  it('applies a batch only after the pilot accepts, and refuses unknown variants', async () => {
    const { tools, useMapInstrumentsStore } = await load();
    const res = await tools.setInstruments({
      reason: 'test',
      changes: [
        { id: 'battery', visible: true, variant: 'used', size: 1.2 },
        { id: 'gps', variant: 'hologram' },
        { id: 'altitude', position: { ax: 'left', ay: 'middle', dx: 10, dy: 20 } },
      ],
    });
    expect(res.ok).toBe(true);
    expect(res.errors?.[0]).toMatch(/gps/);
    const s = useMapInstrumentsStore.getState();
    expect(s.displayMode.battery).toBe('used');
    expect(s.scale.battery).toBe(1.2);
    expect(tools.listInstruments().instruments.find((i) => i.id === 'altitude')?.position).toEqual({ ax: 'left', ay: 'middle', dx: 10, dy: 20 });
  });

  it('changes nothing when the pilot cancels', async () => {
    const { tools, useMapInstrumentsStore } = await load();
    accept = false;
    const res = await tools.setInstruments({ reason: 'test', changes: [{ id: 'battery', variant: 'used' }] });
    expect(res.ok).toBe(false);
    expect(useMapInstrumentsStore.getState().displayMode.battery).toBeUndefined();
  });

  it('saves a layout from a list, applies it, then deletes it', async () => {
    const { tools, useMapInstrumentsStore } = await load();
    const saved = await tools.proposeLayout({ name: 'Survey', reason: 'test', instruments: [{ id: 'battery', variant: 'used' }, { id: 'gps' }], apply: true });
    expect(saved.ok).toBe(true);
    const layout = useMapInstrumentsStore.getState().savedLayouts.Survey!;
    expect(Object.keys(layout.visible).filter((k) => layout.visible[k]).sort()).toEqual(['battery', 'gps']);
    expect(useMapInstrumentsStore.getState().activePreset).toBe('Survey');
    expect((await tools.proposeLayout({ name: 'Minimal', reason: 'x' })).ok).toBe(false);
    expect((await tools.deleteLayout({ name: 'Survey', reason: 'x' })).ok).toBe(true);
    expect(useMapInstrumentsStore.getState().savedLayouts.Survey).toBeUndefined();
    expect((await tools.deleteLayout({ name: 'Minimal', reason: 'x' })).ok).toBe(false);
  });

  it('applies a built-in layout by name', async () => {
    const { tools, useMapInstrumentsStore } = await load();
    expect((await tools.applyLayout({ name: 'Minimal', reason: 'x' })).ok).toBe(true);
    expect(useMapInstrumentsStore.getState().activePreset).toBe('Minimal');
  });

  it('plans Action button changes with validation', async () => {
    const { tools } = await load();
    let n = 0;
    const plan = tools.planActionButtons([], [
      { op: 'create', label: 'Hook', target: { kind: 'servo', channel: 9 }, positions: [{ label: 'Closed', value: 1100 }, { label: 'Open', value: 1900 }], hold: true },
      { op: 'create', label: 'Bad', target: { kind: 'servo', channel: 9 }, positions: [{ label: 'x', value: 3000 }] },
      { op: 'delete', id: 'nope' },
    ], () => `b${++n}`);
    expect(plan.next).toHaveLength(1);
    expect(plan.next[0]).toMatchObject({ id: 'b1', label: 'Hook', hold: true, icon: 'servo' });
    expect(plan.errors).toHaveLength(2);
  });

  it('plans channel, mode and command buttons with a colour, red for risky commands', async () => {
    const { tools } = await load();
    let n = 0;
    const plan = tools.planActionButtons([], [
      { op: 'create', label: 'Lights', color: '#EC4899', target: { kind: 'channel', channel: 7 }, positions: [{ label: 'Off', value: 0 }, { label: 'On', value: 1900 }] },
      { op: 'create', label: 'Hover', target: { kind: 'mode' }, positions: [{ label: '', mode: 'LOITER' }, { label: '', mode: 'RTL' }] },
      { op: 'create', label: 'Kill', target: { kind: 'command', command: 185 }, positions: [{ label: '', params: [1] }] },
      { op: 'create', label: 'Bad', target: { kind: 'command', command: 31010 }, positions: [{ label: '', params: [1, 2, 3, 4, 5, 6, 7, 8] }] },
      { op: 'create', label: 'Bad2', target: { kind: 'channel', channel: 7 }, positions: [{ label: '', value: 2500 }] },
    ], () => `b${++n}`);
    expect(plan.errors).toHaveLength(2);
    expect(plan.next.map((b) => b.target.kind)).toEqual(['channel', 'mode', 'command']);
    expect(plan.next[0]!.color).toBe('#ec4899');
    expect(plan.next[1]!.positions.map((p) => p.mode)).toEqual(['LOITER', 'RTL']);
    expect(plan.next[2]!.positions[0]).toEqual({ label: '', value: 0, params: [1] });
    expect(plan.lines.map((l) => !!l.danger)).toEqual([false, false, true]);
  });

  it('gives a button its icon colour unless it has its own', async () => {
    const { accentOf } = await import('../components/map/instruments/ActionButtonsInstrument');
    expect(accentOf({ icon: 'servo' })).toBe('#3b82f6');
    expect(accentOf({ icon: 'servo', color: '#ec4899' })).toBe('#ec4899');
  });

  it('keeps a start position only on outputs and only when it exists', async () => {
    const { parseButton } = await import('../components/map/instruments/ActionButtonsInstrument');
    const ch = { id: 'a', label: 'Lights', icon: 'light', target: { kind: 'channel', channel: 7 }, positions: [{ label: 'Off', value: 1000 }, { label: 'On', value: 2000 }] };
    expect(parseButton({ ...ch, start: 1 })?.start).toBe(1);
    expect(parseButton({ ...ch, start: 2 })?.start).toBeUndefined();
    expect(parseButton({ id: 'b', label: 'Loiter', icon: 'servo', start: 0, target: { kind: 'mode' }, positions: [{ label: '', mode: 'LOITER' }] })?.start).toBeUndefined();
  });

  it('keeps momentary only where it can revert', async () => {
    const { parseButton } = await import('../components/map/instruments/ActionButtonsInstrument');
    expect(parseButton({ id: 'a', label: 'Horn', icon: 'bell', momentary: true, target: { kind: 'channel', channel: 8 }, positions: [{ label: '', value: 1900 }] })?.momentary).toBe(true);
    expect(parseButton({ id: 'b', label: 'Loiter', icon: 'servo', momentary: true, target: { kind: 'mode' }, positions: [{ label: '', mode: 'LOITER' }] })?.momentary).toBeUndefined();
  });

  it('docks an instrument next to another and undocks it again', async () => {
    const { tools, useMapInstrumentsStore } = await load();
    const res = await tools.setInstruments({ reason: 'x', changes: [{ id: 'battery', placement: { dockWith: 'gps' } }] });
    expect(res.ok).toBe(true);
    const g = Object.values(useMapInstrumentsStore.getState().groups).find((x) => x.members.includes('battery'));
    expect(g?.members).toEqual(['gps', 'battery']);
    const listed = tools.listInstruments().instruments.find((i) => i.id === 'battery');
    expect(listed?.placement).toBe('docked');
    await tools.setInstruments({ reason: 'x', changes: [{ id: 'battery', placement: 'map' }] });
    expect(Object.values(useMapInstrumentsStore.getState().groups).some((x) => x.members.includes('battery'))).toBe(false);
  });

  it('still reads servo and relay buttons saved before the new kinds', async () => {
    const { ActionButtons } = { ActionButtons: await import('../components/map/instruments/ActionButtonsInstrument') };
    expect(ActionButtons.parseButton({ id: 'a', label: 'Hook', icon: 'grip', hold: true, target: { kind: 'servo', channel: 9 }, positions: [{ label: 'Open', value: 1900 }] }))
      .toEqual({ id: 'a', label: 'Hook', icon: 'grip', hold: true, target: { kind: 'servo', channel: 9 }, positions: [{ label: 'Open', value: 1900 }] });
    expect(ActionButtons.parseButton({ id: 'b', label: 'Lamp', kind: 'relay', relay: 2, on: true })?.target).toEqual({ kind: 'relay', relay: 2 });
  });

  it('creates, updates and deletes buttons in the same store the instrument uses', async () => {
    const { tools, useActionButtonsStore } = await load();
    await tools.proposeActionButtons({ reason: 'x', changes: [{ op: 'create', label: 'Light', icon: 'light', target: { kind: 'relay', relay: 0 }, positions: [{ label: 'Off', value: 0 }, { label: 'On', value: 1 }] }] });
    const [b] = useActionButtonsStore.getState().byId.actions!;
    expect(b).toMatchObject({ label: 'Light', icon: 'light', target: { kind: 'relay', relay: 0 } });
    await tools.proposeActionButtons({ reason: 'x', changes: [{ op: 'update', id: b!.id, label: 'Lights' }] });
    expect(useActionButtonsStore.getState().byId.actions![0]!.label).toBe('Lights');
    expect(JSON.parse(localStorage.getItem('ardudeck.instrument.actionButtons') ?? '[]')[0].label).toBe('Lights');
    await tools.proposeActionButtons({ reason: 'x', changes: [{ op: 'delete', id: b!.id }] });
    expect(useActionButtonsStore.getState().byId.actions).toEqual([]);
  });
});
