'use client';
import { useQuery } from '@tanstack/react-query';
import { useAgentTeamsStore } from '@/lib/agentteams-store';
import { ApiError } from '@/lib/api-error';
import { collaborationApi } from '@/lib/solo-dev-collaboration-api';

export const collaborationDenied=(error:unknown)=>error instanceof ApiError&&[401,403,404].includes(error.status);
export function useCollaborationView(project:string,requirement:string,enabled:boolean) {
  const user=useAgentTeamsStore(s=>s.sessionUser);
  const mode=useAgentTeamsStore(s=>s.sessionMode);
  const controller=useAgentTeamsStore(s=>s.controllerUrl);
  let controllerScope='configured-controller';
  try{const url=new URL(controller);controllerScope=url.origin+url.pathname;}catch{/* never include raw configuration credentials in cache keys */}
  const scope=JSON.stringify([user,mode,controllerScope,project,requirement]);
  const query=useQuery({
    queryKey:['solo-dev','collaboration',scope],
    enabled:enabled&&!!project&&!!user,
    queryFn:({signal})=>collaborationApi.view(project,requirement,signal),
    staleTime:0,retry:false,refetchOnMount:'always',refetchOnWindowFocus:'always',refetchOnReconnect:'always',
    refetchInterval:q=>collaborationDenied(q.state.error)?false:q.state.data?.collaboration?.status==='queued'||q.state.data?.collaboration?.status==='running'?2000:5000,
  });
  const view=collaborationDenied(query.error)?undefined:query.data;
  return {query,view,scope,username:user,fresh:query.isSuccess&&!query.isFetching&&!query.isError&&!query.isPaused};
}
