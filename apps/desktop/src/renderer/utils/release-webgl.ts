import type { WebGLRenderer } from 'three';

/**
 * Frees a renderer together with its graphics context. dispose() alone leaves the context to the
 * garbage collector, and the browser drops the oldest one still in use once 16 are open.
 * Waits for the canvas to leave the page: React may mount the same canvas a second time.
 */
export function releaseWebGl(renderer: WebGLRenderer): void {
  const canvas = renderer.domElement;
  renderer.dispose();
  setTimeout(() => {
    if (!canvas.isConnected) renderer.getContext().getExtension('WEBGL_lose_context')?.loseContext();
  }, 0);
}
