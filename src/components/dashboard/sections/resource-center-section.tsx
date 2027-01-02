'use client';

import { useEffect,useState } from 'react';
import { Tabs,TabsList,TabsTrigger,TabsContent } from '@/components/ui/tabs';
import { SkillCenter } from '@/components/dashboard/sections/skills/skill-center';
import { SkillReleaseGovernance } from '@/components/dashboard/sections/skills/skill-release-governance';
import { useAgentTeamsStore } from '@/lib/agentteams-store';
import { currentHashParams,hashForSection } from '@/lib/nav-hash';

export function ResourceCenterSection() {
  const user=useAgentTeamsStore(s=>s.sessionUser);
  const level=useAgentTeamsStore(s=>s.userLevel),mode=useAgentTeamsStore(s=>s.sessionMode),url=useAgentTeamsStore(s=>s.controllerUrl);
  let controller='configured-controller';try{const parsed=new URL(url);controller=parsed.origin+parsed.pathname;}catch{/* deployment backend */}
  const identity=JSON.stringify([user,level,mode,controller]);
  const [tab,setTab]=useState(()=>currentHashParams()?.get('tab')==='governance'?'governance':'packages');
  useEffect(()=>{
    const update=()=>setTab(currentHashParams()?.get('tab')==='governance'?'governance':'packages');
    window.addEventListener('hashchange',update);return()=>window.removeEventListener('hashchange',update);
  },[]);
  const change=(value:string)=>{
    setTab(value);
    if(typeof window!=='undefined'&&window.location.hash.replace(/^#/,'').split('?')[0]===hashForSection('skills'))
      window.history.replaceState(window.history.state,'','#'+hashForSection('skills')+(value==='governance'?'?tab=governance':''));
  };
  // The Controller-owned release API is not tied to the older enterprise
  // options probe; its real Team permission/404 response is authoritative.
  if(!user)return <div className="space-y-4"><SkillCenter key={identity}/></div>;
  return <Tabs value={tab} onValueChange={change} className="gap-4">
    <TabsList aria-label="技能管理分类"><TabsTrigger value="packages">原技能包目录</TabsTrigger><TabsTrigger value="governance">团队技能发布治理</TabsTrigger></TabsList>
    <TabsContent value="packages"><div className="rounded-md border bg-muted/20 p-3 text-xs text-muted-foreground">原技能包目录与已有 Worker 副本仍保持独立；上传与原分发不代表已通过新 Team 技能发布审核。</div><div className="mt-4"><SkillCenter key={identity}/></div></TabsContent>
    <TabsContent value="governance"><SkillReleaseGovernance key={identity} identity={identity}/></TabsContent>
  </Tabs>;
}
