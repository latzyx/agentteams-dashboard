'use client';

import { lazy, Suspense, useEffect, useMemo, useState } from 'react';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useAgentTeamsStore } from '@/lib/agentteams-store';
import { hashForSection } from '@/lib/nav-hash';

const AgentsSection = lazy(() => import('./team-agents/team-agents-section').then(m => ({ default: m.AgentsSection })));
const TeamsSection = lazy(() => import('./team-agents/team-agents-section').then(m => ({ default: m.TeamsSection })));
const HumansSection = lazy(() => import('./humans-section').then(m => ({ default: m.HumansSection })));
const Organization = lazy(() => import('./enterprise/organization'));

type ResourceTab = 'workers' | 'teams' | 'humans' | 'organization';

interface ResourceTabDef {
  id: ResourceTab;
  label: string;
  /** 管理员可见（与 nav-items 的 minLevel 同口径，M19）。 */
  minLevel?: 3;
  /** 仅企业版可见。 */
  enterprise?: boolean;
}

const TABS: ResourceTabDef[] = [
  { id: 'workers', label: 'Agent' },
  { id: 'teams', label: '团队' },
  { id: 'humans', label: '用户', minLevel: 3 },
  { id: 'organization', label: '组织架构', minLevel: 3, enterprise: true },
];

/** 从分层 hash 第三段解析初始 tab（#console/resources/humans → humans）。 */
function tabFromHash(visible: ResourceTab[]): ResourceTab {
  if (typeof window === 'undefined') return 'workers';
  const segments = window.location.hash.slice(1).split('?')[0].split('/').filter(Boolean);
  const last = segments[2];
  return visible.includes(last as ResourceTab) ? (last as ResourceTab) : 'workers';
}

/**
 * 成员与组织（F7.1 资源收敛 + 组织合并）：Agent / 团队 / 用户 / 组织架构
 * 统一在一个容器页内按页签切换。既有 section 原样挂载（功能零删减）；
 * 旧深链 #console/resources/<tab>（含 organization）直达对应页签。
 * 页签切换写入对应分层 hash，浏览器前进/后退与旧书签全部保持可用。
 */
export function ResourcesSection() {
  const userLevel = useAgentTeamsStore((s) => s.userLevel);
  const enterpriseEnabled = useAgentTeamsStore((s) => s.enterpriseEnabled);

  const visibleTabs = useMemo(
    () => TABS.filter((t) => (!t.minLevel || userLevel >= t.minLevel) && (!t.enterprise || enterpriseEnabled)),
    [userLevel, enterpriseEnabled],
  );
  const tabIds = useMemo(() => visibleTabs.map((t) => t.id), [visibleTabs]);

  const [tab, setTab] = useState<ResourceTab>(() => tabFromHash(tabIds));

  // 外部深链（浏览器前进/后退）跟随：hashchange 时同步 tab。
  useEffect(() => {
    const onHashChange = () => setTab(tabFromHash(tabIds));
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, [tabIds]);

  const activeTab: ResourceTab = tabIds.includes(tab) ? tab : 'workers';

  const switchTab = (next: string) => {
    const id = next as ResourceTab;
    if (id === activeTab) return;
    setTab(id);
    window.location.hash = `#${hashForSection(id)}`;
  };

  return (
    <div className="space-y-4">
      <Tabs value={activeTab} onValueChange={switchTab}>
        <TabsList aria-label="成员与组织分类">
          {visibleTabs.map((t) => (
            <TabsTrigger key={t.id} value={t.id}>{t.label}</TabsTrigger>
          ))}
        </TabsList>
      </Tabs>
      <Suspense
        fallback={
          <div className="py-16 text-center text-sm text-muted-foreground">加载资源视图…</div>
        }
      >
        {activeTab === 'workers' && <AgentsSection />}
        {activeTab === 'teams' && <TeamsSection />}
        {activeTab === 'humans' && <HumansSection />}
        {activeTab === 'organization' && <Organization />}
      </Suspense>
    </div>
  );
}
