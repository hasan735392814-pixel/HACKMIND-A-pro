import { useCallback, useEffect, useRef } from 'react';
import { useLocation, useNavigate, useNavigationType } from 'react-router-dom';
import { useAuth } from '../../contexts/AuthContext';
import {
  closeTopBackOverlay,
  consumePendingSentinelPop,
  hasOpenBackOverlay,
  resolveBackAction,
  resolveHomeRoute,
  updateInAppHistoryStack
} from '../../services/navigation/backNavigation';

/**
 * Coordinates Android browser/PWA/WebView back navigation with React Router's
 * in-app history stack and open modal/drawer overlays.
 */
export function AppBackNavigationManager() {
  const location = useLocation();
  const navigate = useNavigate();
  const navigationType = useNavigationType();
  const { user } = useAuth();

  const currentRoute = `${location.pathname}${location.search}`;
  const isAuthenticated = Boolean(user);
  const stackRef = useRef<string[]>([currentRoute]);
  const currentRouteRef = useRef(currentRoute);
  const isAuthenticatedRef = useRef(isAuthenticated);
  const guardInstalledForRouteRef = useRef<string | null>(null);
  const handlingInternalBackRef = useRef(false);

  useEffect(() => {
    isAuthenticatedRef.current = isAuthenticated;
  }, [isAuthenticated]);

  useEffect(() => {
    currentRouteRef.current = currentRoute;
    stackRef.current = updateInAppHistoryStack({
      stack: stackRef.current,
      nextRoute: currentRoute,
      action: navigationType
    });

    // When a sub-route is opened directly with no prior in-app history, install
    // one lightweight guard entry so Android Back returns to Home instead of exiting.
    const homeRoute = resolveHomeRoute(isAuthenticatedRef.current);
    const currentPathname = location.pathname || '/';
    const needsDirectEntryGuard =
      stackRef.current.length === 1 &&
      currentPathname !== homeRoute &&
      !hasOpenBackOverlay() &&
      guardInstalledForRouteRef.current !== currentRoute;

    if (needsDirectEntryGuard && typeof window !== 'undefined' && typeof window.history?.pushState === 'function') {
      const state = window.history.state && typeof window.history.state === 'object'
        ? (window.history.state as Record<string, unknown>)
        : {};
      // Only add guard on fresh direct entries (Router idx === 0 or absent).
      if (state.idx === undefined || state.idx === 0) {
        if (!state.__hackmindDirectGuard) {
          window.history.pushState(
            { ...state, __hackmindDirectGuard: true, __hackmindGuardRoute: currentRoute },
            '',
            window.location.href
          );
          guardInstalledForRouteRef.current = currentRoute;
        }
      }
    }
  }, [currentRoute, location.pathname, navigationType]);

  const handleBackRequest = useCallback(
    (source: 'popstate' | 'native', event?: PopStateEvent): boolean => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
        return false;
      }

      if (source === 'popstate' && consumePendingSentinelPop()) {
        return true;
      }

      if (source === 'popstate' && handlingInternalBackRef.current) {
        handlingInternalBackRef.current = false;
        return false;
      }

      // 1. Always close the topmost modal/dialog/drawer/dropdown first.
      if (closeTopBackOverlay()) {
        return true;
      }

      const decision = resolveBackAction({
        currentRoute: currentRouteRef.current,
        historyStack: stackRef.current,
        isAuthenticated: isAuthenticatedRef.current,
        hasOpenOverlay: false
      });

      if (source === 'popstate') {
        // Guard against exiting when backing out of a direct-entry sub-route.
        if (decision.kind === 'navigate_home' && decision.targetRoute) {
          const eventState = event?.state as Record<string, unknown> | null;
          const poppedDirectGuard = Boolean(
            guardInstalledForRouteRef.current &&
              guardInstalledForRouteRef.current === currentRouteRef.current &&
              (!eventState || !eventState.__hackmindDirectGuard)
          );
          if (poppedDirectGuard) {
            guardInstalledForRouteRef.current = null;
            stackRef.current = [decision.targetRoute];
            handlingInternalBackRef.current = true;
            navigate(decision.targetRoute, { replace: true });
            return true;
          }
        }
        return false;
      }

      // Native / WebView / Capacitor custom back events
      if (decision.kind === 'navigate_previous' && decision.targetRoute) {
        stackRef.current = stackRef.current.slice(0, -1);
        navigate(decision.targetRoute, { replace: true });
        return true;
      }

      if (decision.kind === 'navigate_home' && decision.targetRoute) {
        stackRef.current = [decision.targetRoute];
        navigate(decision.targetRoute, { replace: true });
        return true;
      }

      return false;
    },
    [navigate]
  );

  useEffect(() => {
    if (typeof window === 'undefined') return;

    const onPopState = (event: PopStateEvent) => {
      handleBackRequest('popstate', event);
    };

    const onNativeBackEvent = (event: Event) => {
      const handled = handleBackRequest('native');
      if (handled && typeof event.preventDefault === 'function') {
        event.preventDefault();
      }
    };

    // Capture phase ensures overlay dismissal runs cleanly before secondary listeners.
    window.addEventListener('popstate', onPopState, true);
    document.addEventListener('backbutton', onNativeBackEvent);
    document.addEventListener('hackmind:android-back', onNativeBackEvent);

    return () => {
      window.removeEventListener('popstate', onPopState, true);
      document.removeEventListener('backbutton', onNativeBackEvent);
      document.removeEventListener('hackmind:android-back', onNativeBackEvent);
    };
  }, [handleBackRequest]);

  return null;
}
