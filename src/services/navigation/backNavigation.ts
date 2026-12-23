import { useEffect, useId, useRef } from 'react';

interface OverlayEntry {
  id: string;
  close: () => void;
  pushedSentinel: boolean;
}

const overlayStack: OverlayEntry[] = [];
let pendingSentinelPops = 0;

function readHistoryStateObject(): Record<string, unknown> {
  if (typeof window === 'undefined') return {};
  const current = window.history.state;
  return current && typeof current === 'object' ? (current as Record<string, unknown>) : {};
}

export function getOpenBackOverlayCount(): number {
  return overlayStack.length;
}

export function hasOpenBackOverlay(): boolean {
  return overlayStack.length > 0;
}

export function consumePendingSentinelPop(): boolean {
  if (pendingSentinelPops > 0) {
    pendingSentinelPops -= 1;
    return true;
  }
  return false;
}

/**
 * Registers an overlay (modal, dialog, drawer, menu) with the LIFO back-navigation stack.
 * Returns a cleanup function that removes the overlay without blindly calling history.back().
 */
export function registerBackOverlay(id: string, close: () => void, pushSentinel = true): () => void {
  let pushedSentinel = false;
  if (pushSentinel && typeof window !== 'undefined' && typeof window.history?.pushState === 'function') {
    const baseState = readHistoryStateObject();
    window.history.pushState(
      {
        ...baseState,
        __hackmindOverlay: true,
        __hackmindOverlayId: id
      },
      '',
      window.location.href
    );
    pushedSentinel = true;
  }

  const entry: OverlayEntry = { id, close, pushedSentinel };
  overlayStack.push(entry);

  return () => {
    const idx = overlayStack.findIndex((item) => item.id === id);
    if (idx === -1) return;
    const [removed] = overlayStack.splice(idx, 1);

    // Only pop the sentinel if we pushed it AND it is still the top history state.
    if (
      removed.pushedSentinel &&
      typeof window !== 'undefined' &&
      window.history?.state &&
      (window.history.state as Record<string, unknown>).__hackmindOverlayId === removed.id
    ) {
      pendingSentinelPops += 1;
      window.history.back();
    }
  };
}

/**
 * Closes the topmost registered overlay. Returns true if an overlay was closed.
 */
export function closeTopBackOverlay(): boolean {
  const top = overlayStack.pop();
  if (!top) return false;
  // Mark sentinel consumed so cleanup does not pop history a second time.
  top.pushedSentinel = false;
  top.close();
  return true;
}

export function resetBackOverlayStackForTests(): void {
  overlayStack.length = 0;
  pendingSentinelPops = 0;
}

/**
 * Pure helper to maintain an in-app navigation history stack without duplicates or loops.
 */
export function updateInAppHistoryStack(params: {
  stack: readonly string[];
  nextRoute: string;
  action: 'PUSH' | 'REPLACE' | 'POP';
  maxLength?: number;
}): string[] {
  const { stack, nextRoute, action, maxLength = 50 } = params;
  const cleanRoute = nextRoute || '/';
  const next = [...stack];

  if (next.length === 0) {
    return [cleanRoute];
  }

  if (action === 'REPLACE') {
    next[next.length - 1] = cleanRoute;
    return next.slice(-maxLength);
  }

  if (action === 'POP') {
    const existingIdx = next.lastIndexOf(cleanRoute);
    if (existingIdx !== -1) {
      return next.slice(0, existingIdx + 1);
    }
    return [cleanRoute];
  }

  // PUSH: avoid consecutive duplicate entries to prevent back loops.
  if (next[next.length - 1] === cleanRoute) {
    return next;
  }
  next.push(cleanRoute);
  return next.slice(-maxLength);
}

export interface BackActionDecision {
  kind: 'close_overlay' | 'navigate_previous' | 'navigate_home' | 'allow_exit';
  targetRoute?: string;
}

export function resolveHomeRoute(isAuthenticated: boolean): '/' | '/app' {
  return isAuthenticated ? '/app' : '/';
}

/**
 * Pure decision function for Android hardware/browser back navigation.
 */
export function resolveBackAction(params: {
  currentRoute: string;
  historyStack: readonly string[];
  isAuthenticated: boolean;
  hasOpenOverlay: boolean;
}): BackActionDecision {
  if (params.hasOpenOverlay) {
    return { kind: 'close_overlay' };
  }

  const stack = params.historyStack;
  if (stack.length > 1) {
    const prev = stack[stack.length - 2];
    if (prev && prev !== params.currentRoute) {
      return { kind: 'navigate_previous', targetRoute: prev };
    }
  }

  const homeRoute = resolveHomeRoute(params.isAuthenticated);
  const currentPathname = params.currentRoute.split('?')[0].split('#')[0] || '/';
  const isAtHome = currentPathname === homeRoute;

  if (!isAtHome) {
    return { kind: 'navigate_home', targetRoute: homeRoute };
  }

  return { kind: 'allow_exit' };
}

/**
 * Hook that connects any modal, dialog, drawer, or dropdown to the Android back button.
 */
export function useBackOverlay(isOpen: boolean, onClose: () => void): void {
  const reactId = useId();
  const onCloseRef = useRef(onClose);

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    if (!isOpen) return;
    return registerBackOverlay(`overlay:${reactId}`, () => {
      onCloseRef.current();
    });
  }, [isOpen, reactId]);
}
