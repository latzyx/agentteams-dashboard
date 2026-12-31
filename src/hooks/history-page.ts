import type { QueryClient } from '@tanstack/react-query';
import { matrixApi } from '@/lib/matrix-api';

import { matrixMessageKey } from '@/lib/matrix-sync-buffer';

// Historical pages are contiguous at a given cursor. Both consumers follow
// the returned end cursor, even if the other reader chose a different limit.
type HistorySession = {
  homeserver: string;
  accessToken: string;
  historySession: string;
  userId: string;
  deviceId: string;
  isLoggedIn: boolean;
  syncGeneration: number;
};

export function historyPage(client: QueryClient, session: HistorySession,
  room: string, from: string, limit: number) {
  return client.fetchQuery({
    queryKey: ['matrix-history-page', ...matrixMessageKey(room, session), from],
    queryFn: () => matrixApi.getRoomMessages(session.homeserver, session.accessToken, room, { dir: 'b', limit, from }),
    staleTime: 30_000,
    gcTime: 30_000,
    retry: false,
  });
}
