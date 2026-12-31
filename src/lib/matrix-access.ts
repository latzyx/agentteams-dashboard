// Unified Matrix access layer for the browser.
//
// Two session shapes can drive the Matrix UI:
//  1. Regular Matrix login: homeserver + access token live in `matrix-store`.
//  2. WeCom enterprise SSO: the credential is the server-side Dashboard
//     session cookie; `wecom-session` only carries the explicit session marker
//     and Matrix user id. No fake homeserver/token is injected into
//     `matrix-store`, and Matrix proxy routes resolve the credential from the
//     cookie (`wecomMatrix`).
//
// Callers that need "is there a usable Matrix session?" should use
// `connected` rather than checking homeserver/accessToken truthiness.
import { useMatrixStore } from './matrix-store';
import { useWecomSession } from './wecom-session';

export interface MatrixAccess {
  homeserver: string;
  accessToken: string;
  userId: string;
  isLoggedIn: boolean;
  /** Explicit WeCom SSO session marker (credential lives server-side). */
  isWecom: boolean;
  /** True when an authenticated Matrix session is usable (isLoggedIn + credentials). */
  connected: boolean;
  /** True when credentials exist for an API call (kept for legacy call sites that did not gate on isLoggedIn). */
  hasSession: boolean;
  syncGeneration: number;
  historySession: string;
  deviceId: string;
  previousLogin?: number;
}

type MatrixState = ReturnType<typeof useMatrixStore.getState>;
type WecomState = ReturnType<typeof useWecomSession.getState>;

function buildAccess(matrix: MatrixState, wecom: WecomState): MatrixAccess {
  if (wecom.active) {
    return {
      homeserver: '',
      accessToken: '',
      userId: wecom.userId,
      isLoggedIn: true,
      isWecom: true,
      connected: Boolean(wecom.userId),
      hasSession: Boolean(wecom.userId),
      syncGeneration: matrix.syncGeneration,
      historySession: matrix.historySession,
      deviceId: '',
    };
  }
  return {
    homeserver: matrix.homeserver,
    accessToken: matrix.accessToken,
    userId: matrix.userId,
    isLoggedIn: matrix.isLoggedIn,
    isWecom: false,
    connected: Boolean(matrix.isLoggedIn && matrix.homeserver && matrix.accessToken),
    hasSession: Boolean(matrix.homeserver && matrix.accessToken),
    syncGeneration: matrix.syncGeneration,
    historySession: matrix.historySession,
    deviceId: matrix.deviceId,
    previousLogin: matrix.previousLogin,
  };
}

/** Snapshot outside React (event handlers, non-hook helpers). */
export function getMatrixAccess(): MatrixAccess {
  return buildAccess(useMatrixStore.getState(), useWecomSession.getState());
}

/** Reactive access for components/hooks. */
export function useMatrixAccess(): MatrixAccess {
  const matrix = useMatrixStore();
  const wecom = useWecomSession();
  return buildAccess(matrix, wecom);
}
