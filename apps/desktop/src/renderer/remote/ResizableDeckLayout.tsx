/**
 * Mobile-first, touch- and mouse-draggable resizable multi-panel layout for Remote Deck.
 *
 * Viewport-aware breakpoints so panels NEVER get crushed into cramped narrow columns:
 * - 1 panel: edge-to-edge 100% x 100%.
 * - 2 panels:
 *     - Portrait: full-width vertical split (100% width) with draggable horizontal handle.
 *     - Landscape: full-height side-by-side split with draggable vertical handle.
 * - 3+ panels on portrait phones (width < 640px):
 *     - Full-width single-column scrollable stack; every panel has its own touch-draggable
 *       bottom height handle (sensible defaults per instrument type, saved per view set).
 * - 3+ panels on landscape phones (width >= 640px, height < 520px):
 *     - 2-column scrollable stack (each column 320-420px+ wide) with per-panel draggable height.
 * - 3-4 panels on tablets / large screens (width >= 768px, height >= 520px):
 *     - Full-screen resizable 3-panel or 2x2 split with draggable row + column dividers.
 *
 * Double-tapping any divider resets it to its default ratio/height.
 */

import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';

const COMPACT_VIEWS = new Set(['battery', 'altitude', 'speed', 'gps', 'flight-mode']);
const CANVAS_VIEWS = new Set(['svt', 'map']);
const MIN_RATIO = 0.14;
const MAX_RATIO = 0.86;
const MIN_STACK_PX = 88;
const DOUBLE_TAP_MS = 320;

interface SplitState {
  row: number;
  col: number;
  heights: number[];
}

function defaultStackHeight(viewId: string, isLandscapePhone: boolean): number {
  if (CANVAS_VIEWS.has(viewId)) return isLandscapePhone ? 250 : 300;
  if (viewId === 'attitude') return isLandscapePhone ? 210 : 240;
  if (COMPACT_VIEWS.has(viewId)) return 132;
  return 210;
}

function defaultRowRatio(views: string[], isLandscape: boolean): number {
  if (views.length === 2 && !isLandscape) {
    const firstCompact = COMPACT_VIEWS.has(views[0]!);
    const secondCompact = COMPACT_VIEWS.has(views[1]!);
    if (!firstCompact && secondCompact) return 0.7;
    if (firstCompact && !secondCompact) return 0.3;
  }
  if (views.length === 3 && !isLandscape && !COMPACT_VIEWS.has(views[0]!)) {
    return 0.58;
  }
  return 0.5;
}

function defaultColRatio(views: string[], isLandscape: boolean): number {
  if (views.length === 2 && isLandscape) {
    const firstCompact = COMPACT_VIEWS.has(views[0]!);
    const secondCompact = COMPACT_VIEWS.has(views[1]!);
    if (!firstCompact && secondCompact) return 0.66;
    if (firstCompact && !secondCompact) return 0.34;
  }
  if (views.length === 3 && isLandscape && !COMPACT_VIEWS.has(views[0]!)) {
    return 0.58;
  }
  return 0.5;
}

function storageKey(views: string[], mode: string): string {
  return `ardudeck-remote-layout:v2:${views.join(',')}:${mode}`;
}

function clampRatio(v: number): number {
  return Math.max(MIN_RATIO, Math.min(MAX_RATIO, v));
}

function loadSplit(views: string[], mode: string, isLandscape: boolean, isLandscapePhone: boolean): SplitState {
  const fallback: SplitState = {
    row: defaultRowRatio(views, isLandscape),
    col: defaultColRatio(views, isLandscape),
    heights: views.map((v) => defaultStackHeight(v, isLandscapePhone)),
  };
  try {
    const raw = localStorage.getItem(storageKey(views, mode));
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Partial<SplitState>;
    return {
      row: typeof parsed.row === 'number' && Number.isFinite(parsed.row) ? clampRatio(parsed.row) : fallback.row,
      col: typeof parsed.col === 'number' && Number.isFinite(parsed.col) ? clampRatio(parsed.col) : fallback.col,
      heights:
        Array.isArray(parsed.heights) && parsed.heights.length === views.length
          ? parsed.heights.map((h, i) =>
              typeof h === 'number' && Number.isFinite(h) ? Math.max(MIN_STACK_PX, h) : fallback.heights[i]!,
            )
          : fallback.heights,
    };
  } catch {
    return fallback;
  }
}

function saveSplit(views: string[], mode: string, state: SplitState): void {
  try {
    localStorage.setItem(storageKey(views, mode), JSON.stringify(state));
  } catch {
    // Ignore private-browsing storage restrictions.
  }
}

function useViewportSize(): { width: number; height: number } {
  const [size, setSize] = useState<{ width: number; height: number }>(() => ({
    width: typeof window !== 'undefined' ? window.innerWidth : 390,
    height: typeof window !== 'undefined' ? window.innerHeight : 844,
  }));
  useEffect(() => {
    const update = () => setSize({ width: window.innerWidth, height: window.innerHeight });
    window.addEventListener('resize', update);
    window.addEventListener('orientationchange', update);
    return () => {
      window.removeEventListener('resize', update);
      window.removeEventListener('orientationchange', update);
    };
  }, []);
  return size;
}

interface DividerProps {
  axis: 'horizontal' | 'vertical';
  ariaLabel: string;
  onDragDelta: (clientX: number, clientY: number) => void;
  onDragEnd: () => void;
  onReset: () => void;
}

function DividerHandle({ axis, ariaLabel, onDragDelta, onDragEnd, onReset }: DividerProps): JSX.Element {
  const [active, setActive] = useState(false);
  const lastTapRef = useRef(0);
  const draggingRef = useRef(false);
  const movedRef = useRef(false);

  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    draggingRef.current = true;
    movedRef.current = false;
    setActive(true);
  };

  const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!draggingRef.current) return;
    movedRef.current = true;
    onDragDelta(e.clientX, e.clientY);
  };

  const finish = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!draggingRef.current) return;
    draggingRef.current = false;
    setActive(false);
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // Ignore if already released.
    }
    if (!movedRef.current) {
      const now = Date.now();
      if (now - lastTapRef.current < DOUBLE_TAP_MS) {
        lastTapRef.current = 0;
        onReset();
        return;
      }
      lastTapRef.current = now;
    } else {
      onDragEnd();
    }
  };

  const isHorizontal = axis === 'horizontal';
  return (
    <div
      role="separator"
      aria-orientation={axis}
      aria-label={ariaLabel}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={finish}
      onPointerCancel={finish}
      style={{ touchAction: 'none' }}
      className={`relative z-[1200] flex items-center justify-center flex-shrink-0 select-none ${
        isHorizontal
          ? 'h-3 w-full cursor-row-resize bg-surface-raised/90 border-y border-subtle/80'
          : 'w-3 h-full cursor-col-resize bg-surface-raised/90 border-x border-subtle/80'
      }`}
    >
      {/* Generous invisible hit area for effortless single-finger touch resizing. */}
      <div
        className={`absolute ${
          isHorizontal ? '-top-2.5 -bottom-2.5 left-0 right-0' : '-left-2.5 -right-2.5 top-0 bottom-0'
        }`}
      />
      <div
        className={`rounded-full transition-colors ${
          isHorizontal ? 'w-11 h-1' : 'h-11 w-1'
        } ${active ? 'bg-blue-400' : 'bg-content-tertiary/65'}`}
      />
    </div>
  );
}

interface ResizableDeckLayoutProps {
  views: string[];
  resizeLabel: string;
  renderPanel: (viewId: string, idx: number) => ReactNode;
}

export function ResizableDeckLayout({
  views,
  resizeLabel,
  renderPanel,
}: ResizableDeckLayoutProps): JSX.Element {
  const { width, height } = useViewportSize();
  const isLandscape = width > height;
  const isNarrowPhone = width < 640;
  const isLandscapePhone = isLandscape && height < 520;
  const isTabletOrDesktop = width >= 768 && height >= 520;
  const modeKey = isNarrowPhone ? 'phoneP' : isLandscapePhone ? 'phoneL' : isLandscape ? 'tabL' : 'tabP';

  const containerRef = useRef<HTMLDivElement>(null);
  const [split, setSplit] = useState<SplitState>(() => loadSplit(views, modeKey, isLandscape, isLandscapePhone));
  const viewsKey = views.join(',');

  useEffect(() => {
    setSplit(loadSplit(views, modeKey, isLandscape, isLandscapePhone));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [viewsKey, modeKey]);

  const notifyResize = useCallback(() => {
    window.dispatchEvent(new Event('resize'));
  }, []);

  const persistState = useCallback(
    (next: SplitState) => {
      saveSplit(views, modeKey, next);
      notifyResize();
    },
    [views, modeKey, notifyResize],
  );

  const updateRowFromClientY = useCallback((clientY: number) => {
    const rect = containerRef.current?.getBoundingClientRect();
    if (!rect || rect.height <= 0) return;
    setSplit((prev) => ({ ...prev, row: clampRatio((clientY - rect.top) / rect.height) }));
  }, []);

  const updateColFromClientX = useCallback((clientX: number) => {
    const rect = containerRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0) return;
    setSplit((prev) => ({ ...prev, col: clampRatio((clientX - rect.left) / rect.width) }));
  }, []);

  const commitCurrent = useCallback(() => {
    setSplit((curr) => {
      persistState(curr);
      return curr;
    });
  }, [persistState]);

  const resetRow = useCallback(() => {
    setSplit((prev) => {
      const next = { ...prev, row: defaultRowRatio(views, isLandscape) };
      persistState(next);
      return next;
    });
  }, [views, isLandscape, persistState]);

  const resetCol = useCallback(() => {
    setSplit((prev) => {
      const next = { ...prev, col: defaultColRatio(views, isLandscape) };
      persistState(next);
      return next;
    });
  }, [views, isLandscape, persistState]);

  // 1 panel: full bleed
  if (views.length <= 1) {
    return (
      <div ref={containerRef} className="flex-1 min-h-0 min-w-0 relative overflow-hidden">
        {views.length === 1 ? renderPanel(views[0]!, 0) : null}
      </div>
    );
  }

  // 2 panels: vertical full-width stack in portrait, side-by-side in landscape
  if (views.length === 2) {
    if (!isLandscape) {
      const topPct = `${(split.row * 100).toFixed(2)}%`;
      return (
        <div ref={containerRef} className="flex-1 min-h-0 flex flex-col overflow-hidden">
          <div className="min-h-0 min-w-0 relative overflow-hidden" style={{ height: topPct }}>
            {renderPanel(views[0]!, 0)}
          </div>
          <DividerHandle
            axis="horizontal"
            ariaLabel={resizeLabel}
            onDragDelta={(_x, y) => updateRowFromClientY(y)}
            onDragEnd={commitCurrent}
            onReset={resetRow}
          />
          <div className="flex-1 min-h-0 min-w-0 relative overflow-hidden">
            {renderPanel(views[1]!, 1)}
          </div>
        </div>
      );
    }
    const leftPct = `${(split.col * 100).toFixed(2)}%`;
    return (
      <div ref={containerRef} className="flex-1 min-h-0 flex flex-row overflow-hidden">
        <div className="min-h-0 min-w-0 relative overflow-hidden" style={{ width: leftPct }}>
          {renderPanel(views[0]!, 0)}
        </div>
        <DividerHandle
          axis="vertical"
          ariaLabel={resizeLabel}
          onDragDelta={(x) => updateColFromClientX(x)}
          onDragEnd={commitCurrent}
          onReset={resetCol}
        />
        <div className="flex-1 min-h-0 min-w-0 relative overflow-hidden">
          {renderPanel(views[1]!, 1)}
        </div>
      </div>
    );
  }

  // 3 or 4 panels on tablet/desktop viewports with ample width AND height: full-screen split
  if (isTabletOrDesktop && (views.length === 3 || views.length === 4)) {
    const topPct = `${(split.row * 100).toFixed(2)}%`;
    const leftPct = `${(split.col * 100).toFixed(2)}%`;

    if (views.length === 3) {
      if (!isLandscape) {
        return (
          <div ref={containerRef} className="flex-1 min-h-0 flex flex-col overflow-hidden">
            <div className="min-h-0 min-w-0 relative overflow-hidden" style={{ height: topPct }}>
              {renderPanel(views[0]!, 0)}
            </div>
            <DividerHandle
              axis="horizontal"
              ariaLabel={resizeLabel}
              onDragDelta={(_x, y) => updateRowFromClientY(y)}
              onDragEnd={commitCurrent}
              onReset={resetRow}
            />
            <div className="flex-1 min-h-0 flex flex-row overflow-hidden">
              <div className="min-h-0 min-w-0 relative overflow-hidden" style={{ width: leftPct }}>
                {renderPanel(views[1]!, 1)}
              </div>
              <DividerHandle
                axis="vertical"
                ariaLabel={resizeLabel}
                onDragDelta={(x) => updateColFromClientX(x)}
                onDragEnd={commitCurrent}
                onReset={resetCol}
              />
              <div className="flex-1 min-h-0 min-w-0 relative overflow-hidden">
                {renderPanel(views[2]!, 2)}
              </div>
            </div>
          </div>
        );
      }
      return (
        <div ref={containerRef} className="flex-1 min-h-0 flex flex-row overflow-hidden">
          <div className="min-h-0 min-w-0 relative overflow-hidden" style={{ width: leftPct }}>
            {renderPanel(views[0]!, 0)}
          </div>
          <DividerHandle
            axis="vertical"
            ariaLabel={resizeLabel}
            onDragDelta={(x) => updateColFromClientX(x)}
            onDragEnd={commitCurrent}
            onReset={resetCol}
          />
          <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
            <div className="min-h-0 min-w-0 relative overflow-hidden" style={{ height: topPct }}>
              {renderPanel(views[1]!, 1)}
            </div>
            <DividerHandle
              axis="horizontal"
              ariaLabel={resizeLabel}
              onDragDelta={(_x, y) => updateRowFromClientY(y)}
              onDragEnd={commitCurrent}
              onReset={resetRow}
            />
            <div className="flex-1 min-h-0 min-w-0 relative overflow-hidden">
              {renderPanel(views[2]!, 2)}
            </div>
          </div>
        </div>
      );
    }

    // 4 panels on tablet/desktop: 2x2 split
    return (
      <div ref={containerRef} className="flex-1 min-h-0 flex flex-col overflow-hidden">
        <div className="min-h-0 flex flex-row overflow-hidden" style={{ height: topPct }}>
          <div className="min-h-0 min-w-0 relative overflow-hidden" style={{ width: leftPct }}>
            {renderPanel(views[0]!, 0)}
          </div>
          <DividerHandle
            axis="vertical"
            ariaLabel={resizeLabel}
            onDragDelta={(x) => updateColFromClientX(x)}
            onDragEnd={commitCurrent}
            onReset={resetCol}
          />
          <div className="flex-1 min-h-0 min-w-0 relative overflow-hidden">
            {renderPanel(views[1]!, 1)}
          </div>
        </div>
        <DividerHandle
          axis="horizontal"
          ariaLabel={resizeLabel}
          onDragDelta={(_x, y) => updateRowFromClientY(y)}
          onDragEnd={commitCurrent}
          onReset={resetRow}
        />
        <div className="flex-1 min-h-0 flex flex-row overflow-hidden">
          <div className="min-h-0 min-w-0 relative overflow-hidden" style={{ width: leftPct }}>
            {renderPanel(views[2]!, 2)}
          </div>
          <DividerHandle
            axis="vertical"
            ariaLabel={resizeLabel}
            onDragDelta={(x) => updateColFromClientX(x)}
            onDragEnd={commitCurrent}
            onReset={resetCol}
          />
          <div className="flex-1 min-h-0 min-w-0 relative overflow-hidden">
            {renderPanel(views[3]!, 3)}
          </div>
        </div>
      </div>
    );
  }

  // 3+ panels on phones (and 5+ on any screen):
  // - Portrait phone (<640px): single full-width column, touch-draggable height per panel.
  // - Landscape phone / wide screen: 2 spacious columns, touch-draggable height per panel.
  const useTwoCols = !isNarrowPhone;
  return (
    <div
      ref={containerRef}
      className={`flex-1 min-h-0 overflow-y-auto overscroll-contain ${
        useTwoCols ? 'grid grid-cols-2 gap-x-px bg-border-subtle content-start' : 'flex flex-col'
      }`}
      style={{ paddingBottom: 'env(safe-area-inset-bottom, 0px)' }}
    >
      {views.map((viewId, idx) => (
        <StackResizableItem
          key={`${viewId}-${idx}`}
          height={split.heights[idx] ?? defaultStackHeight(viewId, isLandscapePhone)}
          resizeLabel={resizeLabel}
          onHeightChange={(h) =>
            setSplit((prev) => {
              const heights = [...prev.heights];
              heights[idx] = h;
              return { ...prev, heights };
            })
          }
          onDragEnd={commitCurrent}
          onReset={() =>
            setSplit((prev) => {
              const heights = [...prev.heights];
              heights[idx] = defaultStackHeight(viewId, isLandscapePhone);
              const next = { ...prev, heights };
              persistState(next);
              return next;
            })
          }
        >
          {renderPanel(viewId, idx)}
        </StackResizableItem>
      ))}
    </div>
  );
}

function StackResizableItem({
  height,
  resizeLabel,
  onHeightChange,
  onDragEnd,
  onReset,
  children,
}: {
  height: number;
  resizeLabel: string;
  onHeightChange: (h: number) => void;
  onDragEnd: () => void;
  onReset: () => void;
  children: ReactNode;
}): JSX.Element {
  const boxRef = useRef<HTMLDivElement>(null);
  return (
    <div className="flex-shrink-0 flex flex-col bg-surface-base">
      <div
        ref={boxRef}
        className="min-w-0 relative overflow-hidden"
        style={{ height: `${Math.round(height)}px` }}
      >
        {children}
      </div>
      <DividerHandle
        axis="horizontal"
        ariaLabel={resizeLabel}
        onDragDelta={(_x, y) => {
          const top = boxRef.current?.getBoundingClientRect().top;
          if (top === undefined) return;
          const maxH = Math.max(280, Math.round(window.innerHeight * 0.85));
          onHeightChange(Math.max(MIN_STACK_PX, Math.min(maxH, y - top)));
        }}
        onDragEnd={onDragEnd}
        onReset={onReset}
      />
    </div>
  );
}
