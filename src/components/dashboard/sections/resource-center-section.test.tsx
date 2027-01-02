import '@testing-library/jest-dom/vitest';
import { act,cleanup,render,screen } from '@testing-library/react';
import { afterEach,expect,it,vi } from 'vitest';
import { useAgentTeamsStore } from '@/lib/agentteams-store';
import { ResourceCenterSection } from './resource-center-section';
vi.mock('@/components/dashboard/sections/skills/skill-center',()=>({SkillCenter:()=> <div>legacy catalog</div>}));
vi.mock('@/components/dashboard/sections/skills/skill-release-governance',()=>({SkillReleaseGovernance:()=> <div>governed Team scope</div>}));
afterEach(()=>{cleanup();window.history.replaceState({},'','#');useAgentTeamsStore.setState({enterpriseEnabled:false,sessionUser:null,sessionMode:null,userLevel:3});});
it('retains legacy catalog and restores enterprise governance deep link without displaying it in an unauthenticated session',()=>{
 window.history.replaceState({},'','#console/resources/skills?tab=governance');
 useAgentTeamsStore.setState({enterpriseEnabled:true,sessionUser:'alice',sessionMode:'matrix',userLevel:2});
 render(<ResourceCenterSection/>);
 expect(screen.getByText('governed Team scope')).toBeVisible();
 expect(screen.getByRole('tab',{name:'原技能包目录'})).toBeVisible();
 act(()=>useAgentTeamsStore.setState({sessionUser:null}));
 expect(screen.queryByText('governed Team scope')).toBeNull();
 expect(screen.getByText('legacy catalog')).toBeVisible();
});
it('Controller-owned release tab remains reachable without legacy enterprise options; actual API decides permissions',()=>{
 window.history.replaceState({},'','#console/resources/skills?tab=governance');
 useAgentTeamsStore.setState({enterpriseEnabled:false,sessionUser:'leader',sessionMode:'stateless',userLevel:1});
 render(<ResourceCenterSection/>);
 expect(screen.getByText('governed Team scope')).toBeVisible();
});
