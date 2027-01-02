'use client';
import {useQuery} from '@tanstack/react-query';
import {useAgentTeamsStore} from '@/lib/agentteams-store';
import {soloDevApi,statusLabels} from '@/lib/solo-dev-api';
import {collaborationDenied} from './use-collaboration-view';

export function useScopedWorkbenchRequirement(project:string,id:string,enabled:boolean){
 const user=useAgentTeamsStore(s=>s.sessionUser),mode=useAgentTeamsStore(s=>s.sessionMode),controller=useAgentTeamsStore(s=>s.controllerUrl);
 let origin='configured-controller';
 try{const u=new URL(controller);origin=u.origin+u.pathname;}catch{/* Do not include raw configuration. */}
 const query=useQuery({queryKey:['solo-dev','workbench-requirement',JSON.stringify([user,mode,origin,project,id])],enabled:enabled&&!!project&&!!id&&!!user,
  queryFn:async({signal})=>{const r=await soloDevApi.requirement(id,project,signal);const d=r?.delivery;if(!r||r.id!==id||typeof r.title!=='string'||!r.title||!Object.hasOwn(statusLabels,r.status)||d?.publication?.ref&&d.publication.ref!==`refs/heads/solodev-candidates/${project}/${id}`)throw new Error('工单证据作用域不一致');return r;},
  staleTime:0,retry:false,refetchOnMount:'always',refetchOnReconnect:'always',refetchOnWindowFocus:'always',refetchInterval:q=>collaborationDenied(q.state.error)?false:q.state.data?.status==='done'?10000:3000});
 const denied=collaborationDenied(query.error);
 return {query,data:!denied&&!query.isError?query.data:undefined,confirmed:query.isSuccess&&!query.isError,denied};
}
