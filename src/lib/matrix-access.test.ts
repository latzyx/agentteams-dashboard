import { afterEach, describe, expect, it } from 'vitest';
import { getMatrixAccess } from './matrix-access';
import { useMatrixStore } from './matrix-store';
import { useWecomSession, __resetWecomSessionForTests } from './wecom-session';
import { mxcToDownloadUrl } from './matrix-media';

afterEach(() => {
  useMatrixStore.getState().logout();
  useMatrixStore.setState({ homeserver: '' });
  __resetWecomSessionForTests();
});

describe('matrix access layer (M8)', () => {
  it('resolves regular Matrix sessions from the matrix store', () => {
    useMatrixStore.getState().setMatrixAuth({
      homeserver: 'https://matrix.test',
      accessToken: 'syt_token',
      userId: '@alice:matrix.test',
      deviceId: 'DEV',
    });
    const access = getMatrixAccess();
    expect(access).toMatchObject({
      isWecom: false,
      connected: true,
      homeserver: 'https://matrix.test',
      accessToken: 'syt_token',
      userId: '@alice:matrix.test',
    });
  });

  it('keeps WeCom sessions out of the Matrix store (no fake homeserver/token)', () => {
    useWecomSession.getState().setSession('@wx:server');
    const access = getMatrixAccess();
    expect(access).toMatchObject({
      isWecom: true,
      connected: true,
      isLoggedIn: true,
      userId: '@wx:server',
      homeserver: '',
      accessToken: '',
    });
    // Nothing fake was injected into the persisted Matrix store.
    const matrix = useMatrixStore.getState();
    expect(matrix.homeserver).toBe('');
    expect(matrix.accessToken).toBe('');
    expect(matrix.isLoggedIn).toBe(false);
  });

  it('builds media URLs without a homeserver for WeCom sessions', () => {
    const url = mxcToDownloadUrl('mxc://matrix.test/abc123', '');
    expect(url).toContain('/api/matrix/media/v3/download/matrix.test/abc123');
    expect(url).not.toContain('homeserver');
    expect(url).not.toContain('wecom.invalid');
  });
});
