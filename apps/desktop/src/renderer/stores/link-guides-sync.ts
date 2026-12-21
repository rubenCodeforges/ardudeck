import { useGuideStore } from './guide-store';

/** A dragged marker changes on every mouse move; phones get it when it settles for a moment. */
const SETTLE_MS = 250;

/** Hands the markers and guides to the main process, which serves them to paired phones. */
export function startLinkGuidesSync(): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const send = () => window.electronAPI?.phonePairGuides?.(useGuideStore.getState().guides);
  send();
  const off = useGuideStore.subscribe((s, p) => {
    if (s.guides === p.guides) return;
    clearTimeout(timer);
    timer = setTimeout(send, SETTLE_MS);
  });
  return () => {
    clearTimeout(timer);
    off();
  };
}
