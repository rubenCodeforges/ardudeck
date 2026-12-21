/** Past damage in steps this long; recordings carry a keyframe about every second. */
const SKIP_S = 1;
const STALL_MS = 3000;

/**
 * Keeps a recording playing past damaged spots. Frames lost on the video link leave gaps the
 * hardware decoder refuses (the element errors out and stays dead), so reload and go on just after.
 */
export function attachPlaybackRecovery(video: HTMLVideoElement, onDamage?: () => void): () => void {
  let lastTime = 0;
  let target = 0;
  let resuming = false;
  let rate = 1;
  let stall: ReturnType<typeof setTimeout> | undefined;

  const clearStall = () => { clearTimeout(stall); stall = undefined; };

  const skip = () => {
    clearStall();
    const next = Math.max(lastTime, target) + SKIP_S;
    if (!Number.isFinite(video.duration) || next >= video.duration) return;
    target = next;
    onDamage?.();
    if (!video.error) {
      resuming = true;
      video.currentTime = next;
      return;
    }
    if (!resuming) rate = video.playbackRate;
    resuming = true;
    video.addEventListener('loadedmetadata', () => {
      video.currentTime = target;
      video.playbackRate = rate;
      void video.play().catch(() => {});
    }, { once: true });
    video.load();
  };

  const onError = () => { if (video.error?.code === MediaError.MEDIA_ERR_DECODE) skip(); };
  const onTime = () => {
    if (video.error || video.seeking) return;
    // load() passes through 0 before the seek lands
    if (resuming && video.currentTime < target - 0.5) return;
    resuming = false;
    lastTime = video.currentTime;
    clearStall();
  };
  const onSeeking = () => {
    clearStall();
    if (resuming) return;
    lastTime = video.currentTime;
    target = 0;
  };
  const onWaiting = () => {
    clearStall();
    if (!video.paused) stall = setTimeout(skip, STALL_MS);
  };

  const events = [['error', onError], ['timeupdate', onTime], ['seeking', onSeeking], ['waiting', onWaiting], ['pause', clearStall]] as const;
  for (const [name, fn] of events) video.addEventListener(name, fn);
  return () => {
    clearStall();
    for (const [name, fn] of events) video.removeEventListener(name, fn);
  };
}
