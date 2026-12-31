// @vitest-environment node
import { afterEach, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { GET } from './route';
import {
  __resetSessionStoreForTests,
  createSession,
  SESSION_COOKIE_NAME,
} from '@/lib/dashboard-session';

vi.mock('@/app/api/agentteams/proxy-helper', () => ({
  getDefaultControllerUrl: () => 'http://controller',
  getAuthToken: async () => 'sa-token',
}));

const token = 'ates_' + 'm'.repeat(43);

afterEach(() => {
  __resetSessionStoreForTests();
  vi.unstubAllGlobals();
  delete process.env.DASHBOARD_SESSION_SECRET;
});

it('serves WeCom session media through the enterprise Matrix proxy without a homeserver param', async () => {
  process.env.DASHBOARD_SESSION_SECRET = 'c'.repeat(64);
  const cookie =
    SESSION_COOKIE_NAME +
    '=' +
    createSession({
      user: 'wx-a',
      crLevel: 2,
      credential: { kind: 'wecom', token, matrixUserId: '@a:server' },
    }).cookieValue;
  const fetchMock = vi.fn().mockResolvedValue(
    new Response('img', { headers: { 'Content-Type': 'image/png' } }),
  );
  vi.stubGlobal('fetch', fetchMock);
  const request = new NextRequest(
    'https://dashboard.test/api/matrix/media/v3/download/matrix.test/clip',
    { headers: { cookie, host: 'dashboard.test' } },
  );
  const res = await GET(request, {
    params: Promise.resolve({ path: ['v3', 'download', 'matrix.test', 'clip'] }),
  });
  expect(res.status).toBe(200);
  const [url, init] = fetchMock.mock.calls[0];
  expect(url).toBe(
    'http://controller/api/v1/enterprise/matrix/_matrix/media/v3/download/matrix.test/clip',
  );
  expect(init.headers.Authorization).toBe('Bearer ' + token);
});
