/**
 * Keep-awake and fullscreen helpers for remote phone/tablet browsers.
 *
 * `navigator.wakeLock` only exists in secure contexts (HTTPS or localhost), so
 * on plain `http://<lan-ip>:<port>` we fall back to playing a tiny muted inline
 * looping video (the NoSleep pattern) triggered inside the user's tap gesture.
 * On iPhone Safari, Fullscreen API is unavailable for normal web pages, so we
 * expose `isFullscreenSupported()` to hide the button instead of rendering a
 * dead control.
 */

// Minimal valid 1x1 black MP4 (ftyp + moov + mdat) for silent inline keep-awake.
const SILENT_MP4_DATA_URI =
  'data:video/mp4;base64,' +
  'AAAAIGZ0eXBpc29tAAACAGlzb21pc28yYXZjMW1wNDEAAAAIZnJlZQAAAu1tZGF0AAACrgYF//+q3EXpvebZSLeWLNgg2SPu73gyNjQgLSBjb3JlIDE1NSByMjkwMSAxZDBmZjhhIC0gSC4yNjQvTVBFRy00IEFWQyBjb2RlYyAtIENvcHlyaWdodCAyMDAzLTIwMTggLSBodHRwOi8vd3d3LnZpZGVvbGFuLm9yZy94MjY0Lmh0bWwgLSBvcHRpb25zOiBjYWJhYz0xIHJlZj0zIGRlYmxvY2s9MTowOjAgYW5hbHlzZT0weDM6MHgxMTMgbWU9aGV4IHN1Ym1lPTcgcHN5PTEgcHN5X3JkPTEuMDA6MC4wMCBtaXhlZF9yZWY9MSBtZV9yYW5nZT0xNiBjaHJvbWFfbWU9MSB0cmVsbGlzPTEgOHg4ZGN0PTEgY3FtPTAgZGVhZHpvbmU9MjEsMTEgZmFzdF9wc2tpcD0xIGNocm9tYV9xcF9vZmZzZXQ9LTIgdGhyZWFkcz0xIGxvb2thaGVhZF90aHJlYWRzPTEgc2xpY2VkX3RocmVhZHM9MCBucj0wIGRlY2ltYXRlPTEgaW50ZXJsYWNlZD0wIGJsdXJheV9jb21wYXQ9MCBjb25zdHJhaW5lZF9pbnRyYT0wIGJmcmFtZXM9MyBiX3B5cmFtaWQ9MiBiX2FkYXB0PTEgYl9iaWFzPTAgZGlyZWN0PTEgd2VpZ2h0Yj0xIG9wZW5fZ29wPTAgd2VpZ2h0cD0yIGtleWludD0yNTAga2V5aW50X21pbj0yNSBzY2VuZWN1dD00MCBpbnRyYV9yZWZyZXNoPTAgcmNfbG9va2FoZWFkPTQwIHJjPWNyZiBtYnRyZWU9MSBjcmY9MjMuMCBxY29tcD0wLjYwIHFwbWluPTAgcXBtYXg9NjkgcXBzdGVwPTQgaXBfcmF0aW89MS40MCBhcT0xOjEuMDAAgAAAAFZliIQAT/8B/+r9/gA+AAgAAAAtZ2QAZAAq2cgA==';

interface WakeLockSentinelLike {
  released?: boolean;
  release(): Promise<void>;
}

export interface KeepAwakeController {
  enable(): Promise<void>;
  disable(): void;
  isActive(): boolean;
}

export function createKeepAwake(): KeepAwakeController {
  let active = false;
  let sentinel: WakeLockSentinelLike | null = null;
  let video: HTMLVideoElement | null = null;

  async function acquireNativeWakeLock(): Promise<boolean> {
    const nav = navigator as Navigator & {
      wakeLock?: { request(type: 'screen'): Promise<WakeLockSentinelLike> };
    };
    if (!nav.wakeLock) return false;
    try {
      sentinel = await nav.wakeLock.request('screen');
      return true;
    } catch {
      return false;
    }
  }

  async function startSilentVideo(): Promise<boolean> {
    if (typeof document === 'undefined') return false;
    if (!video) {
      const el = document.createElement('video');
      el.setAttribute('playsinline', '');
      el.setAttribute('webkit-playsinline', '');
      el.muted = true;
      el.loop = true;
      el.preload = 'auto';
      el.src = SILENT_MP4_DATA_URI;
      el.style.position = 'fixed';
      el.style.width = '1px';
      el.style.height = '1px';
      el.style.opacity = '0.001';
      el.style.pointerEvents = 'none';
      el.style.left = '-10px';
      el.style.top = '-10px';
      document.body.appendChild(el);
      video = el;
    }
    try {
      await video.play();
      return true;
    } catch {
      return false;
    }
  }

  function handleVisibility(): void {
    if (!active || document.visibilityState !== 'visible') return;
    if (sentinel?.released) {
      void acquireNativeWakeLock();
    } else if (video && video.paused) {
      void video.play().catch(() => {});
    }
  }

  return {
    async enable(): Promise<void> {
      active = true;
      document.removeEventListener('visibilitychange', handleVisibility);
      document.addEventListener('visibilitychange', handleVisibility);
      const nativeOk = await acquireNativeWakeLock();
      if (!nativeOk) {
        await startSilentVideo();
      }
    },
    disable(): void {
      active = false;
      document.removeEventListener('visibilitychange', handleVisibility);
      if (sentinel) {
        void sentinel.release().catch(() => {});
        sentinel = null;
      }
      if (video) {
        video.pause();
        video.remove();
        video = null;
      }
    },
    isActive: () => active,
  };
}

export function isFullscreenSupported(): boolean {
  if (typeof document === 'undefined') return false;
  const doc = document as Document & { webkitFullscreenEnabled?: boolean };
  const el = document.documentElement as HTMLElement & { webkitRequestFullscreen?: () => Promise<void> | void };
  return Boolean((doc.fullscreenEnabled || doc.webkitFullscreenEnabled) && (el.requestFullscreen || el.webkitRequestFullscreen));
}

export async function requestFullscreenSafe(): Promise<void> {
  if (!isFullscreenSupported()) return;
  try {
    const el = document.documentElement as HTMLElement & {
      webkitRequestFullscreen?: () => Promise<void> | void;
    };
    if (document.fullscreenElement) return;
    if (el.requestFullscreen) await el.requestFullscreen();
    else if (el.webkitRequestFullscreen) await el.webkitRequestFullscreen();
  } catch {
    // Fullscreen is optional.
  }
}

export async function toggleFullscreenSafe(): Promise<void> {
  if (!isFullscreenSupported()) return;
  try {
    if (document.fullscreenElement) {
      await document.exitFullscreen();
    } else {
      await requestFullscreenSafe();
    }
  } catch {
    // Ignore unsupported fullscreen environments.
  }
}
