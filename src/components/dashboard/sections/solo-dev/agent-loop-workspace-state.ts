import type {SoloRequirement} from '@/lib/solo-dev-api';
import type {CollaborationRecord,CollaborationView} from '@/lib/solo-dev-collaboration-api';

export type LoopDetail='run'|'code'|'trace'|'delivery'|'history';
export type LoopPhase='prepare'|'execute'|'freeze'|'review'|'deliver'|'done'|'blocked'|'unknown';

export function deriveLoopState(req:SoloRequirement,record?:CollaborationRecord|null,confirmed=true,availability?:Pick<CollaborationView,'enabled'|'required'>){
  const d=req.delivery,revision=d?.revision;
  const result=(phase:LoopPhase,label:string,next:string,owner:string,detail:LoopDetail)=>({phase,label,next,owner,detail});
  if(!confirmed)return result('unknown','状态未确认','重新读取当前工单与协作回执','待核对','history');
  if(req.status==='done'){
    if(d?.mode==='local_verified_fixture'&&d.state==='approved'&&d.publication?.status==='published'&&d.publication.ref&&d.publication.actor&&d.publication.at&&Number.isFinite(Date.parse(d.publication.at))&&/^[a-f0-9]{40}$/.test(d.publication.headSha??'')&&d.publication.headSha===d.git?.headSha)
      return result('done','隔离候选已交付','查看已读回的候选与审核记录；不代表生产发布','已完成本次受控范围','delivery');
    return result('unknown','历史结束状态待核对','缺少一致的交付回执，不确认实际发布','待核对','delivery');
  }
  if(req.status==='needs_human'||d?.state==='blocked'||d?.state==='rejected')return result('blocked','需人工核对','查看真实阻塞原因和已保留的证据，不自动续跑','具名管理员核对','history');
  if(req.status==='approved_for_delivery'&&d?.state==='approved'&&revision&&d.reviewer){
    if(d.publication?.status==='unknown')return result('deliver','交付结果待核对','由原审核人刷新后核对同一冻结版本','原审核人：'+d.reviewer,'delivery');
    return result('deliver','已审核 · 待隔离交付','由原审核人确认候选引用写入并读回','原审核人：'+d.reviewer,'delivery');
  }
  if(req.status==='awaiting_review'&&d?.state==='awaiting_review'&&revision)return result('review','待独立具名审核','审核冻结证据，不自动交付','独立具名管理员（服务端核验）','delivery');
  if(record?.status==='cancelled'||record?.status==='failed'||record?.status==='needs_review')return result('blocked',record.status==='cancelled'?'Agent Loop 已取消':'Agent Loop 已停止','核对停止原因，不重复执行或自动交付','管理员核对','run');
  if(record?.cancelRequested)return result('execute','取消待确认','等待实际安全检查点，不宣称上游已停止','后台 Worker','run');
  if(record?.status==='succeeded'){
    if(record.policy&&record.toolEvidence)return result('freeze','实际工作已完成 · 待冻结','核对已测证据并冻结本次审核版本','管理员确认','delivery');
    return result('freeze','实际模型会话已完成','运行固定独立验收，不能以模型回复代替测试','管理员确认','delivery');
  }
  if(record?.status==='queued')return result('execute','后台已排队','等待实际 Worker 准入，不估计排队位置','后台 Worker','run');
  if(record?.status==='running')return result('execute','Agent Loop 执行中',record.traceEvents?.at(-1)?.summary||'等待下一条真实执行回执','后台 Worker','run');
  if(!record&&availability?.enabled===false){if(availability.required||d?.localCase==='github-pytimeparse-typed-materialization-v2')return result('blocked','可信执行配置未就绪','核对运维配置，不可跳过要求的模型动作或测试','平台管理员','run');return result('prepare','当前无模型运行记录','未要求模型动作时，按服务端授权进入固定独立验收','管理员确认','delivery');}
  return result('prepare','待启动与取证','读取可信配置并明确启动本工单','工单管理员','run');
}
