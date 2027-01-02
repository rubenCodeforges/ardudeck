import type { RefObject } from 'react';
import type { CameraSourceConfig } from '../../../shared/camera-types';
import { orientedVideoStyle } from '../../../shared/camera-orientation';

/** The <video> of a feed, turned the way the feed is set. Overlays drawn on top stay upright. */
export function FeedVideo({ source, videoRef, fit }: {
  source: CameraSourceConfig;
  videoRef: RefObject<HTMLVideoElement>;
  fit: 'contain' | 'cover';
}) {
  return (
    <div className="relative h-full w-full overflow-hidden" style={{ containerType: 'size' }}>
      <video
        ref={videoRef}
        className={`absolute max-w-none ${fit === 'cover' ? 'object-cover' : 'object-contain'}`}
        style={orientedVideoStyle(source)}
        muted
        playsInline
        autoPlay
      />
    </div>
  );
}
