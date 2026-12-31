// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GET } from './route';

const upstream = vi.fn();

beforeEach(() => {
  vi.stubGlobal('fetch', upstream.mockReset());
  delete process.env.AGENTTEAMS_ENTERPRISE_ENABLED;
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe('GET /api/auth/enterprise feature probe', () => {
  it('probes enterprise options at the root path (basePath no longer required)', async () => {
    vi.stubEnv('NEXT_PUBLIC_BASE_PATH', '');
    upstream.mockResolvedValueOnce(Response.json({ wecom: true }));
    expect(await (await GET()).json()).toEqual({ enabled: true, wecom: true });
  });

  it('also works with the legacy /dashboard base path', async () => {
    vi.stubEnv('NEXT_PUBLIC_BASE_PATH', '/dashboard');
    upstream.mockResolvedValueOnce(Response.json({ wecom: false }));
    expect(await (await GET()).json()).toEqual({ enabled: true, wecom: false });
  });

  it('respects the explicit AGENTTEAMS_ENTERPRISE_ENABLED=false switch', async () => {
    vi.stubEnv('AGENTTEAMS_ENTERPRISE_ENABLED', 'false');
    expect(await (await GET()).json()).toEqual({ enabled: false, wecom: false });
    expect(upstream).not.toHaveBeenCalled();
  });
});
