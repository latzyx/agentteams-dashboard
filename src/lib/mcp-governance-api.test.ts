// @vitest-environment node
import { afterEach,expect,it,vi } from 'vitest';
import { getMcpAudit,updateMcpPolicy,McpPolicyWriteError } from './mcp-governance-api';
const trace='a'.repeat(32),day='2027-01-02';
const row={traceId:trace,startedAt:day+'T00:00:00Z',action:'call',status:'denied',actor:'alice',role:'worker',worker:'worker-1',server:'mcp-one',reason:'tool_not_granted'};
afterEach(()=>vi.unstubAllGlobals());
it('validates real scope and strips unknown payload and reason content',async()=>{
  const mock=vi.fn().mockResolvedValue(Response.json({scope:'mcp_platform',storage:'oss',day,records:[{...row,password:'secret',reason:'secret'}],nextCursor:'next_1'}));
  vi.stubGlobal('fetch',mock);
  const result=await getMcpAudit({day,server:'mcp-one',actor:'alice',action:'call',status:'denied'});
  expect(result.records[0].reason).toBe('unknown');
  expect(JSON.stringify(result)).not.toContain('secret');
  expect(mock.mock.calls[0][0]).toContain('mcp/audit/?day='+day+'&limit=50&server=mcp-one&actor=alice&action=call&status=denied');
});
it('rejects audit scope mismatch or wrong row filter and never fakes an empty result',async()=>{
  for(const patch of [{scope:'all'},{records:[{...row,actor:'bob'}]},{records:[{...row,traceId:'wrong'}]}]){
    vi.stubGlobal('fetch',vi.fn().mockResolvedValue(Response.json({scope:'mcp_platform',storage:'oss',day,records:[row],...patch})));
    await expect(getMcpAudit({day,actor:'alice'})).rejects.toThrow();
  }
});
it('retains only safe write receipt with denied status; never retries or reads raw errors',async()=>{
  const fetchMock=vi.fn().mockResolvedValue(Response.json({error:'secret-token'},{status:409,headers:{'X-AgentTeams-Trace-ID':trace,'X-AgentTeams-Audit-Status':'pending'}}));
  vi.stubGlobal('fetch',fetchMock);
  try {await updateMcpPolicy('mcp-one','worker-1','rev',[]);throw new Error('must fail');}
  catch(error){expect(error).toBeInstanceOf(McpPolicyWriteError);expect((error as McpPolicyWriteError).receipt).toEqual({traceId:trace,auditStatus:'pending'});expect(String(error)).not.toContain('secret-token');}
  expect(fetchMock).toHaveBeenCalledTimes(1);
});
