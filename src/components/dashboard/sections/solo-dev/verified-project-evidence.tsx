'use client';

import { Badge } from '@/components/ui/badge';
import { CopyButton } from '@/components/dashboard/copy-button';
import type { SoloDeliveryEvidence, SoloLocalVerificationRun } from '@/lib/solo-dev-api';
import { formatTime } from './solo-dev-ui';

export { validLocalEvidence } from '@/lib/solo-dev-evidence-validation';

function Digest({label,value}:{label:string;value:string}) {
  return <div><dt className="text-muted-foreground">{label}</dt><dd className="flex items-start gap-1"><code className="min-w-0 flex-1 break-all">{value}</code><CopyButton text={value} label={'复制'+label}/></dd></div>;
}

function TestRun({title,run,compact=false}:{title:string;run:SoloLocalVerificationRun;compact?:boolean}) {
  return <article className="space-y-2 rounded-lg border p-2.5">
    <div className="flex flex-wrap items-center justify-between gap-1"><h5 className="font-medium">{title}</h5><Badge variant="outline" className={run.passed?'text-status-done':'text-status-failed'}>{run.passed?'实际通过':'实际失败'}</Badge></div>
    <dl className="space-y-2"><div className="grid grid-cols-2 gap-2"><div><dt className="text-muted-foreground">验收用例通过</dt><dd className="text-base font-semibold tabular-nums">{run.passedCases}/{run.total}</dd></div><div><dt className="text-muted-foreground">失败用例</dt><dd className="text-base font-semibold tabular-nums">{run.failedCases}</dd></div>{run.activeCount!==undefined&&<div><dt className="text-muted-foreground">OA 样例：活跃数</dt><dd className="font-mono">{run.activeCount}</dd></div>}{run.overdueCount!==undefined&&<div><dt className="text-muted-foreground">OA 样例：逾期数</dt><dd className="font-mono">{run.overdueCount}</dd></div>}{run.upstreamTotal!==undefined&&<><div><dt className="text-muted-foreground">上游原始回归通过</dt><dd className="text-base font-semibold tabular-nums">{run.upstreamPassed}/{run.upstreamTotal}</dd></div><div><dt className="text-muted-foreground">上游失败 / 错误 / 跳过</dt><dd className="font-mono">{run.upstreamFailures} / {run.upstreamErrors} / {run.upstreamSkipped}</dd></div></>}{run.contextPrecision!==undefined&&<div><dt className="text-muted-foreground">Decimal 上下文精度</dt><dd className="font-mono">{run.contextPrecision}</dd></div>}{run.minutes4_1Seconds!==undefined&&<div><dt className="text-muted-foreground">4.1m 转秒</dt><dd className="font-mono">{run.minutes4_1Seconds}</dd></div>}{run.hours4_1Plus30sSeconds!==undefined&&<div><dt className="text-muted-foreground">4.1h 30s 转秒</dt><dd className="font-mono">{run.hours4_1Plus30sSeconds}</dd></div>}{run.sample?.map((x,i)=><div key={i}><dt className="break-words text-muted-foreground">{x.label}</dt><dd className="break-words font-mono">{x.value}</dd></div>)}<div><dt className="text-muted-foreground">失败条目 / 错误 / 跳过</dt><dd className="font-mono">{run.failureEntries} / {run.errorEntries} / {run.skipped}</dd></div><div><dt className="text-muted-foreground">退出码</dt><dd className="font-mono">{run.exitCode}</dd></div><div><dt className="text-muted-foreground">耗时</dt><dd className="font-mono">{run.durationMs} ms</dd></div></div>
    </dl><details open={!compact}><summary className="cursor-pointer text-muted-foreground">完整输出摘要</summary><dl><Digest label="输出 SHA-256" value={run.outputSha256}/></dl></details>
  </article>;
}

export function VerifiedProjectEvidence({evidence,compact=false}:{evidence:SoloDeliveryEvidence;compact?:boolean}) {
  const {git,verification,publication}=evidence;
  return <div aria-label="真实本地项目验收" role="region" className="space-y-3 rounded-lg border p-3">
    <div className="flex flex-wrap items-center justify-between gap-2"><h4 className="text-sm font-semibold">真实本地 Git 项目验收</h4><Badge variant="secondary">{git?.sourceRepository?'受控 GitHub 来源':git?'受控合成项目':'受控待验证项目'}</Badge></div>
    {evidence.localCase&&<div className="break-words text-muted-foreground">受控验收场景：<span className="font-medium text-foreground">{evidence.localCase}</span></div>}
    <p className="leading-relaxed text-muted-foreground">{evidence.localCase==='github-pytimeparse-typed-materialization-v2'?'仅限受信确定性规则按实际模型许可动作生成的本工单独立候选及固定验收程序；不是模型自由写代码，也不代表任意仓库执行。':'仅限运维预配置的隔离项目及固定独立验收程序，不是 Agent 自动生成代码，也不代表任意仓库执行能力。'}</p>

    {verification?<div className="space-y-2">
      <h5 className="font-semibold">独立验收前后对照</h5>
      <div className="grid gap-2 sm:grid-cols-2"><TestRun title="基线（变更前）" run={verification.baseline} compact={compact}/><TestRun title="候选（变更后）" run={verification.candidate} compact={compact}/></div>
      <dl className="space-y-1.5"><div><dt className="text-muted-foreground">固定验收程序</dt><dd className="break-all font-mono">{verification.command}</dd></div>{verification.suite&&<div><dt className="text-muted-foreground">独立测试套件</dt><dd className="break-all font-mono">{verification.suite}</dd></div>}<Digest label="验收程序 SHA-256" value={verification.verifierSha256}/></dl>
      <p className="text-muted-foreground">显示真实用例通过数、失败数、服务端返回的项目样例计数、进程退出码及输出摘要；不提供未返回的完整日志或下载内容。</p>
    </div>:<p className="text-muted-foreground">控制器尚未返回真实独立验收结果。</p>}
    {git?<><p className="flex flex-wrap items-center gap-1 text-muted-foreground">{compact&&<>候选提交 <code>{git.headSha.slice(0,12)}…</code><CopyButton text={git.headSha} label="复制完整候选提交"/></>}</p><details open={!compact}><summary className="cursor-pointer font-medium">完整 Git 来源与证据摘要</summary><dl className="mt-2 space-y-2">{git.sourceRepository&&<Digest label="来源仓库（固定配置回执）" value={git.sourceRepository}/>} {git.baseBranch&&<Digest label="来源基线引用" value={git.baseBranch}/>} {git.license&&<div><dt className="text-muted-foreground">来源许可证（固定配置回执）</dt><dd>{git.license}</dd></div>}<Digest label="基线提交" value={git.baseSha}/><Digest label="基线 Git 树" value={git.baseTreeSha}/><Digest label="候选提交" value={git.headSha}/><Digest label="候选 Git 树" value={git.treeSha}/><Digest label="候选分支" value={git.candidateBranch}/><Digest label="变更差异 SHA-256" value={git.diffSha256}/><Digest label="固定配置 SHA-256" value={git.configDigest}/><div><dt className="text-muted-foreground">变更文件（{git.changedFiles.length}）</dt><dd><ul className="list-disc break-all pl-4">{git.changedFiles.map(f=><li key={f}>{f}</li>)}</ul></dd></div></dl></details></>:<p className="text-muted-foreground">暂无 Git 对象证据。</p>}
    <div className="space-y-2 border-t pt-2"><h5 className="font-medium">独立交付镜像</h5>
      <Badge variant="outline" className={publication?.status==='published'?'text-status-done':'text-status-waiting'}>{publication?.status==='published'?'候选引用已写入并读回':publication?.status==='pending'?(publication.ref?'已登记交付意图，待核对':'已审核，等待明确交付'):publication?.status==='unknown'?'交付结果待核对':'未交付'}</Badge>
      {publication?.ref&&<dl className="space-y-1.5"><Digest label="交付 Git 引用" value={publication.ref}/>{publication.headSha&&<Digest label="读回候选 SHA" value={publication.headSha}/>}
        {publication.actor&&<div>交付人：{publication.actor}</div>}{publication.at&&<div>交付时间：{formatTime(publication.at)}</div>}</dl>}
      <p className="text-muted-foreground">仅确认候选引用到隔离镜像，不合并主分支、不推送生产仓库、不部署。</p>
    </div>
  </div>;
}
