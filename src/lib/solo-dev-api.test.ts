// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import { soloDevApi, type SoloDurableRun } from './solo-dev-api';
const run: SoloDurableRun = {
  id: 'run-1', project: '', requirementId: 'req-1', status: 'queued',
  createdAt: '2027-01-02T00:00:00Z', updatedAt: '2027-01-02T00:00:00Z',
  attempt: 0, maxAttempts: 3, stepsCompleted: 0, requirementStatus: 'planned', cancelRequested: false,
};
afterEach(() => vi.unstubAllGlobals());
describe('durable execution API response validation', () => {
  it('accepts run id from authoritative response and retains exact scoped route', async () => {
    const scoped = { ...run, project: 'web' };
    const fetchMock = vi.fn().mockResolvedValueOnce(Response.json({ run: scoped }, { status: 202 }))
      .mockResolvedValueOnce(Response.json({ runs: [scoped] }))
      .mockResolvedValueOnce(Response.json({ run: { ...scoped, cancelRequested: true } }));
    vi.stubGlobal('fetch', fetchMock);
    expect(await soloDevApi.submitDurableRun('req-1', 'web', 'stable-key')).toEqual(scoped);
    expect(fetchMock.mock.calls[0][0]).toContain('/solo-dev/projects/web/requirements/req-1/runs/');
    expect(fetchMock.mock.calls[0][1].headers['Idempotency-Key']).toBe('stable-key');
    expect(await soloDevApi.durableRuns('req-1', 'web')).toEqual([scoped]);
    expect((await soloDevApi.cancelDurableRun('req-1', 'run-1', 'web')).cancelRequested).toBe(true);
  });
  it('rejects cross-project, wrong requirement and malformed run data instead of falsely confirming', async () => {
    for (const invalid of [{ ...run, project: 'other' }, { ...run, requirementId: 'other' }, { ...run, status: 'unknown' }]) {
      vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({ run: invalid }, { status: 202 })));
      await expect(soloDevApi.submitDurableRun('req-1', '', 'stable-key')).rejects.toThrow('无法确认结果');
    }
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({ run })));
    await expect(soloDevApi.durableRun('req-1', 'other')).rejects.toThrow('编号不一致');
  });
});

describe('enterprise task-center API', () => {
  const row = { ...run, actor: 'matrix:alice', kind: 'solo_dev' };
  const page = { runs: [row], scope: 'project', storage: 'oss', globalAdmissionEnforced: false };
  it('preserves default-project filter and actor/status/opaque server cursor', async () => {
    const fetchMock = vi.fn().mockResolvedValue(Response.json({ ...page, nextCursor: 'abc_12' }));
    vi.stubGlobal('fetch', fetchMock);
    const result = await soloDevApi.taskCenter({ project: '', actor: 'matrix:alice', status: 'queued', cursor: 'xyz_12', limit: 50 });
    expect(result.runs).toEqual([row]);
    expect(result.nextCursor).toBe('abc_12');
    expect(fetchMock.mock.calls[0][0]).toContain('/solo-dev/task-center/?project=&status=queued&actor=matrix%3Aalice&limit=50&cursor=xyz_12');
  });
  it('rejects false global quota claims, cross-scope rows and duplicate identities', async () => {
    for (const bad of [
      { ...page, globalAdmissionEnforced: true },
      { ...page, scope: 'all' },
      { ...page, runs: [{ ...row, project: 'web' }] },
      { ...page, runs: [{ ...row, actor: 'another' }] },
      { ...page, runs: [row, row] },
      { ...page, nextCursor: 'bad cursor' },
    ]) {
      vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json(bad)));
      await expect(soloDevApi.taskCenter({ project: '', actor: 'matrix:alice' })).rejects.toThrow();
    }
  });
});
