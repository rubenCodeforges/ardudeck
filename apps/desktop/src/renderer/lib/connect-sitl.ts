import { useConnectionStore } from '../stores/connection-store';
import { isPrimaryLinkUp } from './primary-link';

/** The connection panel does this too, but it is not there while the sidebar is folded. True once connected. */
export async function connectToSitl(wanted: () => boolean): Promise<boolean> {
  for (let attempt = 0; attempt < 30; attempt++) {
    await new Promise((r) => setTimeout(r, 1000));
    const link = useConnectionStore.getState();
    if (isPrimaryLinkUp(link.connectionState)) return true;
    if (!wanted()) return false;
    if (link.isConnecting) continue;
    if (await link.connect({ type: 'tcp', host: '127.0.0.1', tcpPort: 5760, protocol: 'mavlink' }).catch(() => false)) return true;
  }
  return false;
}
