import { create } from 'zustand';
import type { LinkBondNotice, LinkBondStatus } from '../../shared/ipc-channels';

interface LinkBondState {
  /** Null while the vehicle is reached over one link only. */
  status: LinkBondStatus | null;
  lastNotice: LinkBondNotice | null;
}

/** Every link to the connected vehicle, which one carries the traffic, and the last switch. */
export const useLinkBondStore = create<LinkBondState>(() => ({ status: null, lastNotice: null }));

/** Primary window: follow the bond from the main process. */
export function startLinkBondFeed(): () => void {
  const api = window.electronAPI;
  if (!api?.onLinkBondChanged) return () => {};
  void api.linkBondStatus?.().then((status) => useLinkBondStore.setState({ status })).catch(() => {});
  const offStatus = api.onLinkBondChanged((status) => {
    useLinkBondStore.setState(status ? { status } : { status: null, lastNotice: null });
  });
  const offEvent = api.onLinkBondEvent?.((notice) => useLinkBondStore.setState({ lastNotice: notice }));
  return () => {
    offStatus();
    offEvent?.();
  };
}

export function pinBondLink(id: string | null): void {
  void window.electronAPI?.linkBondPin?.(id);
}
