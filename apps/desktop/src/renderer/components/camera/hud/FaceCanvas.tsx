import { useEffect, useRef } from 'react';
import { drawFace, type FaceId, type FaceOptions } from '../../cockpit/faces';
import { readLiveFaceData, type LiveFaceData } from './live-flight-source';

const FONT_LOADS = ['700 12px "B612 Mono"', '700 12px B612'];

interface FaceCanvasProps {
  face: FaceId;
  /** Per-frame options; called every draw, so live values need no re-render. */
  options?: (data: LiveFaceData, size: { w: number; h: number }) => FaceOptions;
  /** Redraw rate. The HUD overlay wants smooth motion, a small map does not. */
  fps?: number;
  className?: string;
  onClick?: (e: React.MouseEvent<HTMLCanvasElement>) => void;
  onWheel?: (e: React.WheelEvent<HTMLCanvasElement>) => void;
}

/** A cockpit face (the same drawing the instrument display shows) on a canvas, fed from live telemetry. */
export function FaceCanvas({ face, options, fps = 20, className, onClick, onWheel }: FaceCanvasProps): JSX.Element {
  const ref = useRef<HTMLCanvasElement | null>(null);
  const optionsRef = useRef(options);
  optionsRef.current = options;

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    for (const f of FONT_LOADS) void document.fonts?.load(f).catch(() => undefined);

    const draw = () => {
      const w = canvas.clientWidth;
      const h = canvas.clientHeight;
      if (w < 2 || h < 2) return;
      const dpr = window.devicePixelRatio || 1;
      const bw = Math.round(w * dpr);
      const bh = Math.round(h * dpr);
      if (canvas.width !== bw || canvas.height !== bh) {
        canvas.width = bw;
        canvas.height = bh;
      }
      const c = canvas.getContext('2d');
      if (!c) return;
      c.setTransform(dpr, 0, 0, dpr, 0, 0);
      c.clearRect(0, 0, w, h);
      const data = readLiveFaceData();
      drawFace(c, face, w, h, data.flight, false, optionsRef.current?.(data, { w, h }));
    };

    draw();
    const timer = window.setInterval(draw, 1000 / fps);
    return () => window.clearInterval(timer);
  }, [face, fps]);

  return <canvas ref={ref} className={className ?? 'absolute inset-0 h-full w-full'} onClick={onClick} onWheel={onWheel} />;
}
