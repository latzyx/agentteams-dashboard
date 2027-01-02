import '@testing-library/jest-dom/vitest';
import { act,cleanup,render,screen,waitFor } from '@testing-library/react';
import { QueryClient,QueryClientProvider } from '@tanstack/react-query';
import { afterEach,expect,it,vi } from 'vitest';
import { useAgentTeamsStore } from '@/lib/agentteams-store';
import { useAuditEvents } from './use-audit-events';
function Consumer(){const q=useAuditEvents();return <div>{q.authorized?q.data?.events?.map(event=><span key={event.id}>{event.actor}</span>):'no access'}</div>;}
afterEach(()=>{cleanup();vi.unstubAllGlobals();});
it('isolates cached audit records across account and level changes',async()=>{
  useAgentTeamsStore.setState({sessionUser:'admin',sessionMode:'matrix',controllerUrl:'http://controller.test',userLevel:3});
  let resolveOther!: (_value:Response)=>void;
  const mocked=vi.fn().mockResolvedValueOnce(Response.json({success:true,events:[{id:'1',actor:'admin-only'}]})).mockImplementationOnce(()=>new Promise(resolve=>{resolveOther=resolve;}));
  vi.stubGlobal('fetch',mocked);
  render(<QueryClientProvider client={new QueryClient()}><Consumer/></QueryClientProvider>);
  expect(await screen.findByText('admin-only')).toBeVisible();
  act(()=>useAgentTeamsStore.setState({sessionUser:'member',userLevel:2}));
  await waitFor(()=>expect(mocked).toHaveBeenCalledTimes(2));
  expect(screen.queryByText('admin-only')).not.toBeInTheDocument();
  act(()=>resolveOther(Response.json({success:true,events:[{id:'2',actor:'member-only'}]})));
  expect(await screen.findByText('member-only')).toBeVisible();
  act(()=>useAgentTeamsStore.setState({userLevel:1}));
  expect(screen.getByText('no access')).toBeVisible();
  expect(screen.queryByText('member-only')).not.toBeInTheDocument();
  expect(mocked).toHaveBeenCalledTimes(2);
});
