// Client-side WeCom session marker.
//
// The enterprise token/store never lives in the browser: the real credential
// is the HttpOnly Dashboard session cookie on the server. This store only
// marks that the current browser session is a WeCom SSO session and exposes
// the Matrix user id for UI identity/rendering. Keeping it separate from
// `matrix-store` avoids injecting a fake homeserver/token into Matrix state.
import { create } from 'zustand';

interface WecomSessionState {
  active: boolean;
  userId: string;
  setSession: (_userId: string) => void;
  clear: () => void;
}

export const useWecomSession = create<WecomSessionState>()((set) => ({
  active: false,
  userId: '',
  setSession: (userId: string) => set({ active: true, userId }),
  clear: () => set({ active: false, userId: '' }),
}));

export function __resetWecomSessionForTests(): void {
  useWecomSession.setState({ active: false, userId: '' });
}
