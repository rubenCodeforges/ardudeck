import { beforeEach, describe, expect, it, vi } from 'vitest';
import { leaveUnlessFlashing, useFlashGuard, whileFlashing } from './flash-guard-store';
import { useNavigationStore } from './navigation-store';

beforeEach(() => {
  useFlashGuard.setState({ running: 0, held: null });
  useNavigationStore.setState({ currentView: 'companion' });
});

describe('flash guard', () => {
  it('holds navigation while a board is flashed and allows it after', async () => {
    let done = () => {};
    const flash = whileFlashing(() => new Promise<void>((r) => { done = r; }));
    useNavigationStore.getState().setView('mission');
    expect(useNavigationStore.getState().currentView).toBe('companion');
    expect(useFlashGuard.getState().held).not.toBeNull();
    done();
    await flash;
    expect(useFlashGuard.getState().held).toBeNull();
    expect(useNavigationStore.getState().currentView).toBe('companion');
    useNavigationStore.getState().setView('mission');
    expect(useNavigationStore.getState().currentView).toBe('mission');
  });

  it('lets go when the flash throws', async () => {
    await expect(whileFlashing(() => Promise.reject(new Error('x')))).rejects.toThrow('x');
    const leave = vi.fn();
    leaveUnlessFlashing(leave);
    expect(leave).toHaveBeenCalledOnce();
  });

  it('leaves on request when the flash hangs', () => {
    void whileFlashing(() => new Promise(() => {}));
    const leave = vi.fn();
    leaveUnlessFlashing(leave);
    expect(leave).not.toHaveBeenCalled();
    useFlashGuard.getState().leaveAnyway();
    expect(leave).toHaveBeenCalledOnce();
    expect(useFlashGuard.getState().running).toBe(0);
  });
});
