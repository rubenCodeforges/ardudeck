// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { StrictMode, act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { i18n } from '../../../../shared/i18n/index.js';
import { DroneBridgeWebView } from './DroneBridgeWebView';

function fire(container: HTMLElement, event: string, detail?: unknown) {
  const el = container.querySelector('webview');
  act(() => {
    el?.dispatchEvent(new CustomEvent(event, { detail }));
  });
}

describe('DroneBridgeWebView', () => {
  let root: Root;
  let container: HTMLDivElement;

  function render() {
    act(() => root.render(<StrictMode><DroneBridgeWebView ip="192.168.4.1" /></StrictMode>));
  }

  beforeEach(async () => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    await i18n.changeLanguage('en');
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    act(() => root.unmount());
    container.remove();
    await i18n.changeLanguage('en');
    vi.useRealTimers();
  });

  it('embeds the bridge web interface and shows a spinner until it loads', () => {
    render();

    const webview = container.querySelector('webview');
    expect(webview).not.toBeNull();
    expect(webview?.getAttribute('src')).toBe('http://192.168.4.1/');
    expect(container.querySelector('[data-testid="bridge-web-loading"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="bridge-web-failed"]')).toBeNull();
  });

  it('stops the spinner once the page finished loading', () => {
    render();
    fire(container, 'did-finish-load');

    expect(container.querySelector('webview')).not.toBeNull();
    expect(container.querySelector('[data-testid="bridge-web-loading"]')).toBeNull();
  });

  it('shows the failure state with a retry button when the main frame fails', () => {
    render();
    fire(container, 'did-fail-load', { errorCode: -102, isMainFrame: true });

    const failed = container.querySelector('[data-testid="bridge-web-failed"]');
    expect(failed).not.toBeNull();
    expect(failed?.querySelector('button')).not.toBeNull();
    expect(container.querySelector('webview')).toBeNull();
  });

  it('reloads the webview on retry after a failure', () => {
    render();
    const first = container.querySelector('webview');
    fire(container, 'did-fail-load', { errorCode: -102, isMainFrame: true });

    const retry = container.querySelector<HTMLButtonElement>('[data-testid="bridge-web-failed"] button');
    expect(retry).not.toBeNull();
    act(() => retry?.click());

    // A fresh webview replaces the failed one and the spinner is back.
    const second = container.querySelector('webview');
    expect(second).not.toBeNull();
    expect(second).not.toBe(first);
    expect(second?.getAttribute('src')).toBe('http://192.168.4.1/');
    expect(container.querySelector('[data-testid="bridge-web-failed"]')).toBeNull();
    expect(container.querySelector('[data-testid="bridge-web-loading"]')).not.toBeNull();
  });

  it('keeps loading when only a subresource fails', () => {
    render();
    fire(container, 'did-fail-load', { errorCode: -301, isMainFrame: false });

    expect(container.querySelector('[data-testid="bridge-web-failed"]')).toBeNull();
    expect(container.querySelector('webview')).not.toBeNull();
    expect(container.querySelector('[data-testid="bridge-web-loading"]')).not.toBeNull();
  });

  it('gives up and shows the failure state when no load event ever arrives', () => {
    vi.useFakeTimers();
    render();

    act(() => vi.advanceTimersByTime(9_000));
    expect(container.querySelector('[data-testid="bridge-web-failed"]')).toBeNull();

    act(() => vi.advanceTimersByTime(1_000));
    expect(container.querySelector('[data-testid="bridge-web-failed"]')).not.toBeNull();
    expect(container.querySelector('webview')).toBeNull();
  });
});