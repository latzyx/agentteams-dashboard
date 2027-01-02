# 企业版 Dashboard 接入与已知限制

本文档说明 AgentTeams Dashboard 的企业版前端接入方式（组织架构 / WeCom SSO / Endpoint 发布 / 云托管等），与后端设计文档 `AgentTeams/docs/design/enterprise.md` 相互对应。

## 1. 部署形态与根路径支持

Dashboard 支持两种部署路径：

| 形态 | `NEXT_PUBLIC_BASE_PATH` | 说明 |
| --- | --- | --- |
| 根路径部署（独立运行） | 留空 / 未设置 | Dashboard 直接服务在 `/`，企业版页面同样可用 |
| 子路径部署（嵌入 AgentTeams） | `/dashboard` | 服务在 `/dashboard/` 下，旧 `/dashboard` 链接会由中间件兼容跳转 |

企业版不再要求 `NEXT_PUBLIC_BASE_PATH === '/dashboard'`：`statefulWorkspace()` 仅在无状态模式（`DASHBOARD_STATELESS=1`）、本地免鉴权模式（`AGENTTEAMS_AUTH_DISABLED=true`）或显式关闭开关时禁用。

| 变量 | 作用 |
| --- | --- |
| `NEXT_PUBLIC_BASE_PATH` | 构建期 basePath，可为空（根路径）或 `/dashboard` |
| `AGENTTEAMS_ENTERPRISE_ENABLED=false` | 显式子开关：关闭 Dashboard 企业版探测与同源代理（默认开启） |
| `AGENTTEAMS_ENTERPRISE_DASHBOARD_URL` | **Controller 侧配置**：登录成功/失败后跳转的 Dashboard 基础地址（默认 `/dashboard`；根路径部署请设为 `/` 或完整地址，如 `https://agents.example.com/`） |
| `AGENTTEAMS_DASHBOARD_URL` | 同上，较低优先级的兼容变量 |
| `AGENTTEAMS_WECOM_REDIRECT_URL` | **Controller 侧配置**：企业微信 OAuth 回调地址；推荐设为 `<dashboard-origin><basePath>/api/auth/wecom/callback` |

## 2. 同源代理路由（推荐，无需在网关注册 `/api/v1`）

Dashboard 通过同源 Next.js 路由代理企业版能力，浏览器只需访问 Dashboard 自身域名：

### 2.1 企业 API 代理

- 路径：`<basePath>/api/agentteams/enterprise/<path>`
- 安全边界：
  - 固定 method + path 白名单（见 `src/app/api/agentteams/enterprise/[...parts]/route.ts`），未知路径/方法直接 404；
  - 必须携带 Dashboard 会话 Cookie；写请求要求 `X-AgentTeams-Dashboard: 1` 且通过同源校验（Origin / `Sec-Fetch-Site`）；
  - 非管理员会话允许 `me`、`session/token`、`endpoints`、`endpoints/*/v1/chat/completions`、`im/options`、任务 Git 路由（`tasks/{id}/git/{status,diff,prepare,commit}`，Controller 按任务归属/团队校验），以及只读的 `quotas*`、`usage`、`repositories*`、`resources`、`agent-shares`、`agent-shares/{kind}/{name}`、`teams/{team}/agents`（Controller 继续按 Human permissionLevel 的 accessibleTeams / accessibleWorkers 与主体 scope 收敛）；其余管理接口与所有写请求（含 `PUT quotas/{kind}/{name}`、`POST/PUT/DELETE repositories`、`POST/PUT/DELETE agent-shares*`）仍要求 dashboard level 3 管理员；
  - 请求体上限 128 KiB（chat completions 为 4 MiB），超限返回 413；
  - 上游不可达/连接中断返回 502，不自动重放写请求；
  - 响应统一 `Cache-Control: no-store`，请求体按流读取至约定上限，超限不转发。Git、额度、使用量、共享与同步来源查询只转发各接口明确约定的参数。
- SA 会话使用服务端 Controller token；Human / WeCom 会话转发各自的用户 token（由 Controller 执行最终鉴权与 Human 绑定复核）。

### 2.2 外部 OpenAI 兼容调用

「我的服务」页面展示的调用地址现在指向 Dashboard 同源代理：

```
<dashboard-origin><basePath>/api/agentteams/enterprise/endpoints/<name>/v1/chat/completions
```

外部系统无需 Dashboard 登录 Cookie，只需携带 Endpoint 调用密钥：

```
Authorization: Bearer atk_...
Content-Type: application/json
```

中间件仅对 `POST .../enterprise/endpoints/<name>/v1/chat/completions` + `atk_` Bearer 放行；其余未登录请求仍然 401。若仍希望直接暴露 `POST /api/v1/enterprise/endpoints/<name>/v1/chat/completions`，需要在网关/反代把 `/api/v1` 路由到 Controller（见第 5 节）。

### 2.3 WeCom SSO 登录流程

1. 登录页「企业微信登录」按钮跳转到同源 `<basePath>/api/auth/wecom/login`；
2. 该路由服务端请求 Controller `/api/v1/enterprise/wecom/login`，把 302 的 IdP 授权地址返回给浏览器（并透传转发头以推导默认回调地址）；
3. 在 Controller 配置 `AGENTTEAMS_WECOM_REDIRECT_URL=<origin><basePath>/api/auth/wecom/callback` 时，IdP 回调到同源 `<basePath>/api/auth/wecom/callback`；该路由把 `code/state` 转发到 Controller `/api/v1/enterprise/wecom/callback`，并透传 `__Host-at-wecom-ticket` Cookie 与跳转地址；
4. 浏览器回到 `<basePath>/api/auth/wecom`，服务端用一次性 ticket 调 `/wecom/exchange`，创建 `credential.kind = 'wecom'` 的 Dashboard 会话（token 只保存在服务端内存会话中，浏览器只拿到 HttpOnly Cookie）。

如果未配置 `AGENTTEAMS_WECOM_REDIRECT_URL`，Controller 默认回调为 `<host>/api/v1/enterprise/wecom/callback`，此时需要网关把 `/api/v1/enterprise/wecom/*` 代理到 Controller（见第 5 节）。

### 2.4 WeCom 会话的 Matrix / 媒体访问

- `DashboardSession.credential` 使用显式联合类型：`sa` / `controller-token` / `matrix` / `wecom`（旧的 `matrix + wecomUserId` 形状在创建会话时会归一化为 `wecom`，保持兼容）。
- WeCom 会话的浏览器端标记保存在独立的 `src/lib/wecom-session.ts` 中，不再向 `useMatrixStore` 注入 `'dashboard-wecom'` token 或 `https://wecom.invalid` homeserver；Matrix API / 媒体代理 helper 通过 `src/lib/matrix-access.ts` 统一判断会话类型。
- `/api/matrix/proxy-helper.ts` 与 `/api/matrix/media/[...path]` 等服务端路由直接从 HttpOnly 会话 Cookie 解析 WeCom 凭据并路由到 Controller `/api/v1/enterprise/matrix`，客户端无需传 `homeserver` 或伪造 Authorization。

### 2.1.1 企业智能体团队共享代理路由

同源代理额外放行以下路径（Controller 契约见 `AgentTeams/docs/design/enterprise.md` 第 8 节）：

- `GET /api/v1/enterprise/agent-shares`、`GET /api/v1/enterprise/agent-shares/{kind}/{name}`、`GET /api/v1/enterprise/teams/{team}/agents`：所有已登录会话可读，Controller 按 L2/L3 团队范围 / 自有范围过滤并返回 403/404；
- `POST /api/v1/enterprise/agent-shares`、`PUT/DELETE /api/v1/enterprise/agent-shares/{kind}/{name}/{team}`：仅 Dashboard level 3 管理员；`DELETE` 仅转发固定的 `revision` 查询参数（忽略其余查询串），写请求仍需 `X-AgentTeams-Dashboard: 1` 与同源校验；
- 路径白名单限制 `kind` 为 `worker|managed`，`name`/`team` 为 DNS-label 风格名称（`^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$`），不匹配返回 404。

## 3. 中间件校验与降级策略

`src/middleware.ts` 对 WeCom 会话的 `/api/v1/me` 校验分为两类：

- **经过 Controller 代理的路由**（`teams` / `workers` / `humans` / `managers` / `tasks` / `enterprise` 等前缀）：不再重复调用 `/api/v1/me`。这些请求会把会话自己的 `ates_` token 转发给 Controller，Controller 每次调用都会重新认证并复核 Human 绑定/离职状态。
- **Dashboard 本地路由**（`audit` / `speech` / `storage` / `avatars` / `skills` / `mcps` / `setup` / `observability` 等）：中间件校验 Controller `/api/v1/me`，并按 10 秒 TTL 缓存结果（`src/lib/wecom-identity-cache.ts`），避免每个本地请求都多一次 Controller 往返。

失效/降级策略：

- `/api/v1/me` 返回 401/403、或返回的 `name`/`permissionLevel` 与会话不匹配：立即驱逐缓存并返回 401，要求重新登录；
- 上游超时/网络错误/5xx：返回 503（fail closed，不提供 stale-if-error 窗口）；
- 退出登录、重新扫码登录换会话时主动驱逐对应会话缓存；
- 本地读请求的 Matrix / WeCom 和已验证 Controller 管理令牌权限变更最多延迟一个 TTL（10 秒）；本地写请求每次重新验证。明确 401/403 或身份不符会销毁对应 Dashboard 会话，而不是让旧 Cookie 下次恢复。Controller 代理路由仍执行自身鉴权。无状态 Bearer 模式的 Dashboard 本地接口不复用缓存身份，每次重新验证，Controller 代理仍保留现有缓存和上游鉴权。旧版仅绑定 SA 而无可核实 Console Cookie 的管理员会话不能访问 Dashboard API，请使用正式 Console 登录或 Controller 管理令牌重新认证。Console 本地读采用 Console 校验缓存（最长 30 秒），写请求实时验证。

## 4. 企业版页面的数据刷新与按钮显示

- 企业版列表/组织类查询使用短 `staleTime`（默认 10 秒，与全站 QueryProvider 默认一致），不再每次切换页面都重新请求；「刷新」按钮会失效整个企业查询族。
- 「获取临时 API 令牌」按钮依据 `session.mode` 与 dashboard 管理员级别显示：WeCom 成员会话以及 level 3 的管理员会话可见（后端契约对所有已认证调用方开放 `POST /session/token`）。

## 5. 直接使用 `/api/v1` 入口（可选）

若部署选择不经过 Dashboard 同源代理，需要在反向代理/网关把以下路径转发到 Controller：

- `/api/v1/enterprise/*` → Controller `/api/v1/enterprise/*`
- `/api/v1/im/*` → Controller `/api/v1/im/*`（IM 页面同源代理走 `/api/agentteams/enterprise/im/*`，平台回调 `/api/v1/im/webhook/<id>` 仍需要网关可达 Controller）
- `/api/v1/quotas/*`、`/api/v1/usage`、`/api/v1/repositories*`、`/api/v1/tasks/{id}/git/*` → Controller 同路径（额度与 Git 页面同源代理同样走 `/api/agentteams/enterprise/*`，转发到 Controller API 根而不是 `/enterprise` 前缀）；
- 若沿用默认 WeCom 回调：`/api/v1/enterprise/wecom/callback` 必须与 Dashboard 同源，否则 `__Host-at-wecom-ticket` Cookie 无法被 `/api/auth/wecom` 读取；
- 同时保持 `AGENTTEAMS_WECOM_REDIRECT_URL` 或默认推导回调地址与实际 gateway host 一致。

## 5.1 IM 接入配置页

- 页面入口：企业版管理员（Dashboard level 3）在「观测与治理 → IM 接入」进入，hash 路由为 `#console/governance/im`，对应 section id `im`（`src/components/dashboard/sections/enterprise/im.tsx`）。
- 功能：通道列表（平台类型、启用/停用、健康状态）、新增/编辑/启用停用/删除通道；按 `GET /api/v1/im/options` 返回的可用平台列表驱动企业微信、钉钉、飞书、微信公众号与显式 mock 平台的表单；回调地址展示与复制；凭据字段脱敏展示（`credentialsSet` + 占位提示「已配置，留空保持不变」）；路由规则（目标类型 `room` / `team` / `leader-dm` / `worker`）、白名单、每分钟限流；健康检查 `GET /api/v1/im/channels/{id}/health` 与测试发送 `POST /api/v1/im/messages`。
- 凭据写入语义：编辑时留空的凭据字段不出现在请求 `credentials` 中（保留原值）；勾选「清除已配置值」提交空字符串清除；输入 `"***"` 时按后端契约保留原值；凭据值不会在任何 API 响应中回显。
- 同源代理：`/api/agentteams/enterprise/im/*` 转发到 Controller `/api/v1/im/*`（`im/options` 对已登录会话可读，其余通道管理、健康检查与测试发送要求 Dashboard 管理员级别 3，写请求仍需 `X-AgentTeams-Dashboard: 1` 与同源校验；`AGENTTEAMS_ENTERPRISE_ENABLED=false` 时整条代理关闭）。
- 平台表单元数据：当前 Controller 的 `/api/v1/im/options` 公开返回 `{enabled, mock, platforms, callbackBase}`；Dashboard 内置与 `docs/design/im-integration.md` 一致的各平台凭据/选项字段元数据，并仅展示 `platforms` 中返回的平台。
- 限制与提示：
  - Controller 需设置 `AGENTTEAMS_IM_ENABLED=1` 才启用 IM 集成；未启用时页面明确提示，不展示通道管理操作。
  - mock 平台仅在显式设置 `AGENTTEAMS_IM_MOCK=1` 时由 `/api/v1/im/options` 返回并在页面提示「仅用于本地开发与测试，请勿在生产环境启用」；不会自动降级到 mock。
  - 仅支持文本消息；个人微信无官方 API，不在支持范围。
  - 健康检查仅校验本地配置，不会调用厂商 API 探测连通性；测试发送要求通道已启用。
  - 回调地址优先使用 `callbackBase`（Controller `AGENTTEAMS_IM_CALLBACK_BASE`），未配置时使用当前 Dashboard 源；实际部署需保证该地址能到达 Controller 的 `/api/v1/im/webhook/<id>`（或在网关把 `/api/v1/im/webhook/*` 转发到 Controller）。

## 5.2 额度与用量中心

- 页面入口：企业版管理员（Dashboard level 3）在「观测与治理 → 额度与用量」进入，hash 路由为 `#console/governance/quotas`，section id 为 `quotas`（`src/components/dashboard/sections/enterprise/quotas.tsx`）。非管理员（L2 团队成员 / L3 Worker 级）同样可见入口，但为只读视图：L2 展示 `accessibleTeams` 范围内的团队与本人主体，L3 展示 `accessibleWorkers` 范围内的 Agent 与本人主体，策略修改入口隐藏。
- API 客户端集中封装在 `src/lib/quota-api.ts`：`GET /api/v1/quotas/{subjectKind}/{name}`、`PUT /api/v1/quotas/{subjectKind}/{name}`（请求体 `{revision, limits}`，`revision` 为整数，新建为 0）、`GET /api/v1/quotas/status?subject=Kind/name`、`GET /api/v1/usage?subject=&dimension=&window=&from=&to=&groupBy=`；每项查询参数与错误体对齐 `AgentTeams/docs/design/quota.md`（`quota_exceeded` 的 `dimension/limit/used/window/resetAt/action`）。
- 页面按「组织 / 团队 / 用户 / Agent / Endpoint」标签页展示主体；主体列表来自现有企业版 `resources`、`endpoints` 与 Dashboard `humans` 接口，逐个调用 `quotas/status?subject=Kind/name`（Controller 未提供“列出全部策略”接口）。组织主体默认名 `default`。
- 每个维度显示已用/上限进度条、百分比、剩余额度、窗口与重置时间（含倒计时）、软限预警色（绿 < 软限 85% · 黄 ≥ 软限 85% · 橙 ≥ 软限 · 红 ≥ 100%）、当前降级状态（`degraded` 列表）与超限动作（`overage`）；`state=exceeded` 或 ≥100% 时给出结构化拒绝原因（维度、上限、已用、重置时间、动作）与恢复提示。
- 策略编辑：点击「编辑策略/配置额度」先读取策略（含 `revision`），保存时携带当前 `revision` 做乐观锁校验（409 `revision_conflict` 时提示刷新重试）；修订内容与审计提示明确“保存写入 `GET /api/v1/audit` 操作审计”。维度集合与后端封闭集合一致；`limit` 必须为正整数。
- 用量明细支持主体、维度、窗口（逐条/小时/天/月聚合）与时间范围筛选，并导出 CSV。非管理员（L2/L3）只读且必须填写有权限的主体，主体列表来自 `/me` 的 `accessibleTeams` / `accessibleWorkers` 与本人账号；`AGENTTEAMS_QUOTA_ENABLED` 未开启导致 `/quotas*` 路由 404 时，页面明确提示需要设置 `AGENTTEAMS_QUOTA_ENABLED=1`，不伪装为空数据。
- 同源代理：`/api/agentteams/enterprise/quotas*`、`/api/agentteams/enterprise/usage` 转发到 Controller `/api/v1/*`；写请求要求 `X-AgentTeams-Dashboard: 1` 与同源校验，策略修改仅 level 3。

## 5.3 仓库与 Git 面板

- 仓库页入口：控制台 → 资源 → 仓库（`#console/resources/repositories`，section id `repositories`，`src/components/dashboard/sections/enterprise/repositories.tsx`）。管理员可见/可写；L2 团队成员可见只读视图，仅展示 `allowedTeams` 允许其团队访问的仓库，新增/编辑/删除操作隐藏。列表展示仓库名称、来源类型（`remote` / `local-path` / `local-import`）与地址、默认分支、保护分支、可达性与默认分支 HEAD、允许团队、凭据引用名（只显示引用名，不输入/不回显密钥）、镜像开关/大小上限/已用与最后同步时间。
- 仓库 CRUD 与 `AgentTeams/docs/design/local-git-development.md` 对齐：`POST /api/v1/repositories` 发送 `{name, spec}`，`PUT /api/v1/repositories/{name}` 发送 `{spec}`（名称不可变），`DELETE /api/v1/repositories/{name}`；来源校验（remote 地址禁止内联 userinfo、local-path/local-import 必须绝对路径、P0 固定 `worktreeMode=true` 且不支持 LFS），删除二次确认，注册/编辑/删除均提示写入操作审计。
- Git 面板入口：任务详情「Git」标签页，以及研发工作台的「Git 面板」按钮（按需加载，不增加首屏请求）。API 客户端集中封装在 `src/lib/git-api.ts`：`GET /api/v1/tasks/{id}/git/status`、`GET .../git/diff?repo=&executionId=`、`POST .../git/prepare {repo, executionId, baseRef?}`、`POST .../git/commit {repo, executionId, message, paths?}`。
- 面板把 v2 权威 development 记录与 `live` 观测合并展示：每个 repository / execution 的分支（base→head）、状态（prepared/committed/conflict 等）、dirty 标记、提交列表、worktree 路径、PR/发布记录（P0 通常为空）与 `live` 观测错误；支持查看 unified diff（截断提示）、prepare 与 commit。commit/prepare 走确认卡片，展示仓库、分支、execution、路径限制（禁止 `.git/**`、符号链接逃逸、子模块）与审计提示；`executionId` 固定为当前任务 id（与后端 `executionId 必须等于任务 id` 契约一致）。
- 权限门控：前端以管理员或任务归属人（`assignedTo` / requester 命中）显示 prepare/commit 操作，其余为只读；代理与 Controller 仍执行最终鉴权（任务归属、团队白名单、保护分支、路径校验与审计 `git_prepare` / `git_commit` / `git_path_denied`）。
- 限制（P0）：merge / rollback / publish(PR) / 冲突解决 / internal-bare / 完整 import-export 尚未实现；P0 Git 面板只读 + prepare/commit；worktree 位于 Controller 可见的 `AGENTTEAMS_GIT_ROOT`，单机/嵌入式部署需与 Worker 共享该目录。

## 5.4 任务用量与额度暂停提示

- 任务详情通过同源路由 `GET /api/agentteams/tasks/{id}?team=` 读取 Controller 任务资源视图（`GET /api/v1/tasks/{id}`），解析 `quota` 块（`{team, tokens: {used, limit, remaining, window, resetAt, softPct, overage, state, level}, degraded, paused}`）以及兼容的 `usage`/`quotaPaused` 字段（`src/lib/quota-api.ts` 的 `taskUsageInfo`）。
- 任务详情「任务概要」展示「额度与用量」卡片：Token 用量（含输入/输出/缓存）、调用量、工具调用、估算成本（后端提供时）、额度进度条与重置时间；接近软限显示橙色预警，已用尽/暂停显示结构化原因、恢复提示与「前往额度与用量调整策略」入口（管理员可点击，非管理员提示联系管理员；`budget_reached` 同时提示可在持续模式提高 Token 总预算）。任务列表卡片在任务数据带 `usage`/`quotaPaused` 字段时显示同款用量环与预警徽章；暂停状态（`quota_paused` / `budget_reached`）在状态徽章与持续模式卡片中给出原因和恢复提示。
- 旧控制器没有 `quota`/`usage` 字段时卡片不显示，不伪造 0 用量；`/tasks/{id}` 404/405 时静默隐藏。

## 5.5 权限配置中心

- 页面入口：企业版管理员（Dashboard level 3）在「观测与治理 → 权限配置」进入，hash 路由为 `#console/governance/permissions`，section id 为 `permissions`（`src/components/dashboard/sections/enterprise/permissions.tsx`）。L2/L3 成员不显示入口，直接访问也会被 section 级门控拦截。
- 页面内容：
  - **当前身份与权限验证**：读取 `GET /api/v1/enterprise/me`，展示账号、Human permissionLevel（L1/L2/L3）、`accessibleTeams`、`accessibleWorkers`、`capabilities`，并按级别给出「允许 / 不可用」能力校验；点击「刷新」重新读取可验证权限变更是否生效。
  - **角色级别与权限边界**：说明 Human permissionLevel 1/2/3 对应的企业能力读写边界（权限配置、额度、仓库、服务、工具授权、IM、托管、弹性、会话与额外能力）。
  - **管理员授权（L1）**：列出当前管理员并支持「授权管理员」（选择用户、二次确认后写入 `permissionLevel=1` 并清空其团队 / Agent 范围与额外能力）与「调整权限」。
  - **用户权限与可见范围**：按关键字与级别筛选用户，展示权限级别、访问范围与额外能力；编辑弹窗可调整权限级别、L2 的 `accessibleTeams`、L3 的 `accessibleWorkers` 与 `capabilities`，对不存在的团队 / Agent 进行前端拦截（避免 Controller 悬空引用校验失败）。保存调用现有 `PUT /api/agentteams/humans/{name}`（Controller merge-patch，返回 403 时提示管理员权限）。
  - **企业微信组织授权规则**：展示当前部门授权规则与上次同步时间，并提供「前往组织架构配置」入口进行预览与同步。
- 前端入口门控矩阵（所有页面写操作仍由 Controller 与同源代理最终鉴权）：
  - L1 / Dashboard level 3：全部企业页面与写操作。
  - L2 / Dashboard level 2：`我的服务`、`额度与用量`（团队只读）、`仓库`（团队只读）；其余企业管理页隐藏。
  - L3 / Dashboard level 1：`我的服务`、`额度与用量`（本人与授权 Agent 只读）；其余页面隐藏。

## 5.6 企业智能体团队共享

- 页面入口：登录后位于「观测与治理 → 智能体共享」，hash 路由 `#console/governance/agent-shares`，section id `agent-shares`（`src/components/dashboard/sections/enterprise/agent-shares.tsx`）。管理员（L1 / Dashboard level 3）可新增、修改与取消共享；L2/L3 可见但为只读视图，隐藏全部写操作，仅展示 Controller 过滤后的团队/自有范围共享，后端 403/404 原样提示。
- 功能：管理员可把企业智能体（现有 Worker `agentKind: worker` 或托管 Agent `agentKind: managed`）共享给一个或多个团队（新增对话框多选团队，逐个 `POST /agent-shares`），权限为 `read`（仅可见）或 `use`（可见 + 可调用）；修改权限调用 `PUT /agent-shares/{kind}/{name}/{team}` 并携带当前 `revision` 做乐观锁，取消共享调用 `DELETE /agent-shares/{kind}/{name}/{team}?revision=<revision>` 且需二次确认；409 冲突提示「刷新后重试」；页面展示共享说明（范围叠加并集且不削弱既有权限、`use` 才可调用、用量计入借用团队并继承最严额度、审计动作 `enterprise_agent_share_create/update/delete`）。
- 视图：按智能体查看（`GET /agent-shares/{kind}/{name}`）与按团队查看（`GET /teams/{team}/agents`）两个标签页；页面同时展示 `GET /resources` 的 `sharedAgents` 与 Worker 的 `shared`/`permission` 字段，以「团队共享」徽章标明来源。
- API 客户端集中封装在 `src/lib/agent-shares-api.ts`：Share 对象字段 `agentKind, agentName, team, permission, revision, createdAt, updatedAt`；归一化兼容 camelCase / snake_case 与数组或 `{shares|agentShares|agents|items|data|records}` 包装，过滤缺少必填字段或非法枚举的条目；错误码 400/403/404/409/503 保留后端消息，409 统一补充「请刷新后重试」。
- 资源/智能体展示联动：`src/components/dashboard/sections/enterprise/shared.tsx` 的 `Resources` 类型补充 `workers[].shared/permission`、`deployTargets`、`sharedAgents`；MCP 工具授权、版本与发布（部署目标）、权限配置（Agent 范围多选）对团队共享来源的智能体标注「团队共享」。

## 5.7 一人团队权限

当前 Controller / Dashboard 代理的一人团队接口均仅限 Dashboard level 3 管理员，因此菜单与直接页面路由同样仅对管理员可见。尚未实现项目级普通成员授权，不把隐藏按钮当作数据隔离。

## 6. 已知限制（与 `docs/design/enterprise.md` 呼应）

- MCP 工具授权、Session 自动弹性、云 VPC / 远程 Agent / 自定义镜像与生产版本发布由 Controller 企业服务执行；页面不再标注「实验能力」。若部署显式使用本地 Mock 适配器（`provider=mock` 或 `AGENTTEAMS_ENTERPRISE_MOCK=1`），页面会按实际 provider / 选项显示 Mock 提示。无 URL 目标的 Endpoint 在未启用 mock 时返回 502。
- 企业状态保存在 Controller 单文档 `enterprise/state.json`（本地测试为内存），尚未纳入 CRD/Reconciler 体系；企业会话保存在 Controller 内存，多副本或重启会导致会话失效（需重新登录），部署时请约束 Controller 单副本或使用会话粘滞。
- Dashboard 会话同样保存在单进程内存：容器重启需要重新登录；`DASHBOARD_SESSION_SECRET` 必须配置（≥64 字符）否则多用户登录 fail-closed。
- 旧的 `matrix + wecomUserId` 会话形状只用于兼容，新登录统一写入 `wecom` 类型；其实际有效期仍受 Controller 内存会话生命周期约束。
- WeCom mock 模式需同时设置 `AGENTTEAMS_ENTERPRISE_MOCK=1` 与 `AGENTTEAMS_WECOM_MOCK=1`（与真实凭据互斥）；仅用于本地验证，未指定 `user` 时默认选择已同步的活跃非管理员成员（否则非管理员 mock 用户），不会默认管理员登录，禁止在生产配置中启用。
- 若网关未转发 `X-Forwarded-Host` / `X-Forwarded-Proto`，WeCom 登录回调默认地址可能与实际外部域名不一致，请显式配置 `AGENTTEAMS_WECOM_REDIRECT_URL`。
- 额度功能默认关闭（`AGENTTEAMS_QUOTA_ENABLED=0`）：关闭时 Controller 不注册 `/api/v1/quotas*` 与 `/api/v1/usage`，额度页会明确提示未启用；打开后额度策略采用对象存储条件写（`quota/` 前缀）与整数 `revision` 乐观锁，租户/组织层级由 Controller 继承链（最严者生效）计算。前端不提供计费/出账能力。
- 本地 Git P0 仅覆盖仓库注册与 `prepare/status/diff/commit`；merge、rollback、publish/PR、冲突自动处理与内部 bare 仓库属于后续阶段，仓库页与 Git 面板不展示未实现的发布/合并按钮。删除仓库不会清理已有 mirror/worktree（P1 GC）。
- 任务列表接口当前不返回逐任务用量，列表用量环仅在任务行携带 `usage`/`quotaPaused` 字段时显示；完整额度用量以任务详情（`GET /api/v1/tasks/{id}`）为准。

## 5.8 一人团队：持久化后台运行第一切片

- 仅企业管理员可在已升级 Controller 上进入工单详情，提交内嵌工作区后台运行，关闭或重新打开页面不会丢失服务端运行记录。工单详情 URL 只保存系统名和工单编号，用于重新读取，不保存运行状态。
- API：`POST /api/v1/enterprise/solo-dev[/projects/{project}]/requirements/{id}/runs`，必须携带 `Idempotency-Key`；新运行返回 HTTP 202 + `{run}`，同键终态重放返回 HTTP 200 + 同一记录。Dashboard 固定方法和路径白名单仅在提交路径向 Controller 转发此 Header。读取列表、单个运行、取消分别复用上述路径、追加 `/{runId}` 和 `/{runId}/cancel`。
- 前端的幂等编号只作为请求意图保存（按登录身份、Controller、项目、工单隔离）。同一次意图以已观察的上一条服务端运行编号为基准，同一历史版本的不同页签不会产生不同键。提交前必须成功保存该编号；丢失回执后保留原编号、重新查询，且只有用户明确操作才同键重放。不自动重发任何提交、同步推进或取消请求。服务器仍是身份、授权、唯一任务和结果的权威。
- 打开详情自动查询该工单的完整运行历史；排队、执行中或回执待确认时每约 2 秒读取，空闲约 5 秒；断网或查询受拒绝时，已有记录标记为上次读回，不把缓存当当前状态。后台任务状态包括 `queued/running/succeeded/failed/cancelled/needs_review`，展示编号、尝试次数、推进步数、时间及取消请求。HTTP 202 仅代表受理，待人工核对必须人工处理，不能自动重试。
- 本轮支持 Controller 内嵌项目文档中的示例工作区闭环、回归记录、技能草稿持久化；`skillPublicationPending=true` 时明确显示共享技能尚未发布。不执行外部 CLI/Git，不代表实际 UAT 或生产发布，也不声称取消已经回滚先前提交的步骤。
- 已启用的全局外部运行层、外部绑定或执行会话暂不允许提交持久后台运行；配置/绑定未确认或外部项目未绑定时暂停新任务和同步流转。已绑定外部环境可明确选择旧同步模式（非持久化）。旧 Controller 不支持后台接口时显示升级提示，不降级自动执行。活动运行或待人工核对期间禁用旧同步推进；所有检查仍由 Controller 执行，前端只做状态提示和交互保护。

## 5.9 企业管理员后台任务中心（SoloDev）

- 工作台 → 任务中心 → 后台任务；仅企业管理员可见，Controller 与 Dashboard API 两级鉴权。既有协作任务、编码执行和一人团队工单入口不变。
- GET `/api/v1/enterprise/solo-dev/task-center`：`project` 缺省表示全部项目（含默认项目），显式空值表示默认项目，其他取合法项目名；`status`、`actor` 为精确服务端过滤；游标为旧查询条件绑定的 URL 安全不透明值，默认 50 条/页、最多 100。列表只报告本页条数，绝不将分页或失败读回当成全局指标。全项目超过扫描限制或任一项目读取失败时，按服务端错误提示人工缩小范围。
- 列表显示真实服务端 `storage` 和 `globalAdmissionEnforced`。OSS 文档存储不宣称跨项目准入控制；PostgreSQL 在服务端开启此能力时才显示已启用。此页仅涵盖持久化 SoloDev 运行，不混入协作任务、编码执行、外部 Git/CLI 或其他服务。
- 详情 URL 保存项目、工单编号及运行编号，不保存运行状态；重开由服务端 GET 查询。展示同工单运行历史、发起人、状态和执行时间；运行编号不冒充 Trace ID（当前合同未提供 Trace ID）。取消请求先明确确认已提交检查点不会回滚，丢失回执仅重新查原记录，不自动重发。
- 跨页签/重开都以服务端数据为准，当前页约每 5 秒刷新，活动详情约每 2 秒刷新。权限拒绝、离线、过期游标等不伪造空列表或成功结果，也不开放写操作。

## 5.10 AgentTeams 平台 MCP 企业治理

- 资产中心 → MCP 工具授权包含「工具授权」和「调用与授权审计」，仅企业管理员可见。既有 Higress AI 网关、模型连接、路由、凭据及原有 Skill/MCP 资源页保持不变，无重复网关部署。
- 工具授权按服务与 Agent 精确匹配，编辑/撤销捕获打开时服务端 revision；发现版本变化停止提交，409/412 不覆盖其他操作者；网络不确定只重新读取，不自动重放。授权成功必须独立 GET 对应策略并确认工具集合及新版本；撤销必须明确读回持久化的空工具记录及新 revision，缺失记录不冒充此次撤销成功。显示的是控制面策略，不宣称外部工具调用已验证。
- 新 Controller 对已有 PUT 工具授权返回 `X-AgentTeams-Trace-ID`（服务端32位小写十六进制）及 `X-AgentTeams-Audit-Status: persisted|pending`。Dashboard 仅转发这两个合法元数据头；没有回执或终态未确认时不宣称已经审计。回执可直接进入追查对应 Trace ID 的页面。
- GET `/api/v1/enterprise/mcp/audit`：`day` UTC 日期；`server/worker/actor/action/status/traceId` 精确过滤；`limit`、不透明游标。返回 `scope=mcp_platform`、`storage=oss`，显示平台自身 grant/revoke/call 的 pending/succeeded/denied/failed，而非 Higress 全量流量、模型 Token 或全部平台操作。扫至边界 `scanLimited=true` 即使无匹配仍须继续下一页；接口未支持、权限拒绝、连接问题不能显示为真实空集合。
- 服务端代理只投影审计合同中的脱敏元数据（身份、角色、服务/Worker、已核验工具标识、策略版本、HTTP/耗时等），固定原因代码，未知字段、原始输入输出、密钥与任意上游错误内容不透传到浏览器。源中没有 Trace 或其他元数据时不推断填充。平台普通操作审计的缓存按账户、级别及 Controller 隔离，权限变化隐藏旧记录。

## 5.11 团队技能版本发布治理（数字员工能力第一切片）

- 资产中心 → 技能 → 团队技能发布治理；使用真实 Controller Team CR 名称及当前身份的 Team 范围，不推断集团/部门/空间/员工级运行权限。传统技能包目录、既有 Worker 副本与分发流程仍是独立路径，不宣称已被本版策略撤回或管控。本版不安装或执行 Skill，不修改 Higress 网关。
- `/api/agentteams/skill-releases` 同源代理对应 Controller `/api/v1/skill-releases`，必须显式 Team；完整控制面仅信任服务端返回 `permissions`：Admin 可起草、发布及撤销；L2 本团队起草/下载；Leader 本团队当前版本下载；未授权身份由 Controller 拒绝。Dashboard 只作便利门禁，不能把角色标签当真实权限。
- ZIP 起草最多8 MiB压缩包、8 MiB解压内容、256文件、目录深度6，Team最多32个受控技能，每Skill最多32个不可变版本与128条操作事件（服务端拒绝超限，历史不自动丢弃）。新技能初始修订为空，新增版本/审核发布/撤销带已读取的精确修订。发布审核者不得是版本起草者，扫描为真实 pass/warn 才允许服务端审核；草稿、扫描待确认、旧包同名冲突不能冒充已发布。
- 版本编号是规范化内容包 SHA-256，当前已发布版本指针、扫描和审核记录均从 Controller 返回。发布或撤销后必须独立读回同Team/Skill及修订；409/断线均不自动重发，不将另一个操作者的状态变化声明为本次成功。
- 下载使用当前发布版本及修订；过期/已撤销/未发布版本不能再走受控下载。只接收与版本匹配的服务端规范化内容摘要 `X-AgentTeams-Skill-Digest`，它不是传输ZIP字节散列；上传或下载均不代表 Worker安装。下载授权Trace回执可复制；Admin/L2 可按服务端游标查询持久授权日志（并非浏览器传输完成证据）。发布/撤销事件编号与 Trace ID 分开显示。
- 代理限定路径和过滤、绑定实际登录Controller凭据，不允许浏览器指定任意上游或自动重放写入。未知响应字段、任意上游错误内容不透传；账号/角色/Controller/Team 缓存隔离。原技能包浏览保留，但非管理员隐藏原上传/编辑/分发/删除操作。

## 6.1 本地审计写入和持久任务

- 每个 Dashboard 实例的本地 JSONL 路径由单进程独占；追加、轮转与读取序列化，归档名含毫秒时间、序列与随机后缀，不覆盖同日历史归档。支持读取旧版日期归档。使用支持 hardlink 的本地卷（例如 Linux ext4/NTFS）。不要让多个实例共享活跃日志文件。
- 本地日志不是防篡改账本；保留最近 30 个归档。生产写入失败记录不含事件内容的错误日志；显式提交审计失败会返回错误。已完成的业务操作不会因审计追加失败而自动重放。集中持久审计、告警投递与强一致业务事务需后续完善。
- 企业代理仍使用固定上游超时。SoloDev 已提供如上内嵌持久队列第一切片；外部 CLI/Git、跨系统副作用和共享技能发布仍须后续支持，不能简单增加超时或自动重放。
- 自定义 Skill 覆盖仍不提供版本级原子切换；请避免同时覆盖同名技能，保留备份；后续需 Controller/MinIO 双侧版本化和兼容迁移。

## 7. 验证命令

```bash
npx vitest run \
  'src/app/api/agentteams/enterprise/[...parts]/route.test.ts' \
  src/app/api/auth/wecom/route.test.ts \
  src/middleware.wecom.test.ts \
  src/lib/matrix-access.test.ts \
  'src/app/api/matrix/media/[...path]/route.wecom.test.ts' \
  src/app/api/auth/enterprise/route.test.ts \
  src/components/dashboard/sections/enterprise/services.test.tsx \
  src/components/dashboard/sections/enterprise/im.test.tsx \
  src/components/dashboard/sections/enterprise/quotas.test.tsx \
  src/components/dashboard/sections/enterprise/repositories.test.tsx \
  src/components/dashboard/sections/enterprise/permissions.test.tsx \
  src/components/dashboard/sections/enterprise/agent-shares.test.tsx \
  src/lib/agent-shares-api.test.ts \
  'src/app/api/agentteams/enterprise/[...parts]/route.agent-shares.test.ts' \
  src/components/dashboard/sections/workbench/development/git-panel.test.tsx \
  src/components/dashboard/sections/task-usage.test.tsx \
  src/lib/quota-api.test.ts \
  src/lib/git-api.test.ts \
  'src/app/api/agentteams/enterprise/[...parts]/route.quota-git.test.ts' \
  'src/app/api/agentteams/tasks/[id]/route.test.ts'
npm run typecheck
npx eslint <modified files>
```

### 5.12 一人团队交付证据与双人审核

工单阶段、后台运行、证据审核及真实发布是分开的概念。内嵌工作区的控制器静态检查仅验证示例及固定文件摘要，不等于业务回归、外部 CLI、Git 合并、UAT、生产发布或 Worker 技能安装；旧工单没有版本化证据时标历史未核实。后台任务成功到待审核后，停止自动流转。管理员须独立于工单提交人及所有执行参与人审核服务端冻结 SHA-256 版本，查看文件摘要及真实检查记录；审核通过仅认可该内嵌证据，驳回需新工单返工。审核操作提交一次，并独立读回确认同一工单/证据版本和审核人；如果回执丢失仅刷新同一状态，不自动重放。外部配置或执行的未核实回执不能作为外部交付凭证。

### 5.13 受控真实本地 Git 验收试点

仅当 Controller 为受支持的具名项目预配置可信固定夹具时，工单进入本地验收流程；不从用户请求接收仓库路径或命令。普通外部项目的旧同步或后台执行仍阻断。管理员点击「运行固定独立验收」后，控制器运行同一独立 Python 标准库验收脚本两次（冻结基线与预置候选），保存 Git 基线/候选提交、树、差异摘要及实际测试通过/失败/业务样例数、退出码、日志摘要和程序摘要。现有 OA 合成项目与 GitHub 开源来源项目分别标识；候选参考补丁均是事先审阅的参考变更，不是 Agent 自主生成的代码。开源来源、基线引用及许可证由 Controller 配置回执显示，未返回则不推断。GitHub 开源验收实例：MIT 许可证 wroberts/pytimeparse，基线原始提交由固定配置锁定；独立 Decimal 上下文验收返回真实转换秒数及测试用例结果。若证据满足固定验收，下一步独立 L1 具名审核，工单变为「已审核·待受控交付」而非完成。仅原具名审核人显式确认相同冻结版本后，控制器将候选引用写入隔离 bare 镜像并读回 SHA；匹配才可标记流程结束。交付未知仅显式刷新后同版本人工核对，不自动重发或另产出候选。该试点不提供任意仓库运行、真实 Git 主分支合并、UAT、生产部署、完整日志下载或 Worker 技能自动安装。

### 5.14 真实模型角色协作、互审与学习样本治理

V8 受控 GitHub 工单只在操作方预配置可信本地模型时启动角色协作，工单仍使用原有 V7 固定独立验收与交付证据门禁。控制器后台按规划→开发建议→模型复核→开发回应→测试建议顺序调用实际提供方并逐轮持久化，页面只呈现公开脱敏回复、模型别名、提供方实际返回的模型标识、声明的权重摘要、真实调用时间、回溯 Trace、上轮关联、输入输出摘要及实际令牌计数（提供方未返回则不显示）。同一模型角色会话与另配复核模型明确区分；不同模型标识不等于权重已独立核验。模型复核意见是建议，不替代独立测试和实名人工审核。配置要求但不可用、运行失败、状态未知都会阻断验收；提交同一工单使用稳定幂等编号，关闭页面后只读后台状态，不自动重跑、不填充虚构消息。
过程奖扣记录实际响应格式、截断、失败等客观事实，不代表语义正确、奖励模型、RL 或实际微调。另列七项固定公开缺陷事实核对，记录 pass/missing/contradictory、预期与实际观察和得分，仍须独立验收与人工审核。实际交付后的每轮公开回复可由原具名独立审核人明确作一次不可变正向、负向或中性标注，不改变既有客观得分。导出示例保持客观分类与人工标签分离，均需后续质量筛查。实际候选交付完成后，原实名独立审核人可明确选择沉淀本地学习草稿；草稿未发布共享技能、未安装 Worker。另需明确同意才能导出脱敏的固定任务样本及公开回复 JSON，仍需筛查，`trainingPerformed:false`；未执行模型训练、权重迭代或外部数据传输。普通工单历史操作流水和计划角色不是模型对话。

### 5.15 SoloDev Agent Loop：真实工具证据先行及有限纠错（V9）

V9 沿用 V8 的协作路由与历史记录。配置受控 GitHub 测试项目后，后台先实际运行固定独立测试，将工具 Trace、时间、Git 对象、基线/候选/上游测试结果和测量证据 SHA-256持久化。模型只根据已测事实作结构化角色决策，不可创建或执行任意补丁和命令。界面按观察→决策→核验→明确交接/纠正/人工阻塞呈现实际 Agent Loop，折叠未执行与历史角色阶段，不以固定角色数冒充实际对话。

- `policy=evidence-first-v1`：每阶段最多 3 次实际尝试（初次 + 2 次纠正），全局最多 15 次模型调用、15 分钟；角色可明确转人工，复核通过则条件跳过开发回应，无虚假回复。每次尝试保留开始/结束时间、判定状态、固定失败原因、结构化差异、脱敏公开回复（若实际存在）、Trace 及纠正关联。模型有效公开回复与实际工具测试值分开；未取得的回复、未执行节点均不虚构。运行失败或达到上限停止，不能点击重新提交跳过。
- 后端客观计数为角色核验通过/拒绝/失败/纠正次数，仅衡量规则与流转，不宣称语义质量或模型改进。独立工具通过不意味着模型协作、审批或交付通过。
- 全部角色规则通过，独立验收界面才允许核对并冻结已有真实工具证据；模型提出修改或不确定意见时，具名独立审核人必须填写 12–300 字符的处置依据，明确认可已验证的参考修复。审核后必须独立读回处置依据和冻结版本，仍不得自动交付。
- 新增只读 `GET .../collaboration/audit-export` 下载本工单脱敏运营审计 JSON，从严格作用域和授权控制返回，包含实际工具证据、尝试和人工处置回执。没有新训练、样本导出或模型权重操作入口；既有历史导出时间只作审计记录。运营正负反馈用于人工总结，与训练无关；已真实交付后可由原实名审核人明确保存 Skill 草稿，仍不自动发布或安装 Worker。
- 旧策略仍保留原 V8 证据历史与独立审核。有限本地验证项目使用预置参考代码，不代表 Agent 自主代码修复，不允许任意 GitHub 项目运行、不推送上游、不部署。

操作台默认显示当前 Agent Loop 状态、下一步、阶段导航、所选角色实际决策和右侧代码/工具上下文；窄屏使用「运行过程 / 代码与测试证据 / 调用链路」切换，避免多栏挤压。调用链基于 Controller 持久 `traceEvents`，保留工具预约、实际测试、角色租约、HTTP 请求尝试、HTTP 响应、确定性校验、纠正、只读动作、跳过及人工阻塞事件；点击事件查看父子 Trace、公开角色任务与实际工具摘要、真实计时/Token（仅提供方实际返回）、失败原因和关联输出。未确认网络调用明确为未知，不捏造入参或响应，原始公开 JSON 只用于辅助核对。代码页直接展示固定 MIT 项目的实际 Git unified diff、变更文件、增减行数和摘要，明确该代码是工程预置参考提交，角色只读分析，不是 AI 自动写代码。没有完整 diff 回执时不构造代码内容。

### 5.16 一人团队后台统一准入、容量与取消（V10）

后台任务中心在原 `solo_dev` 嵌入运行之外新增 `solo_dev_collaboration`（Agent Loop）任务类型，按实际服务端项目/发起人/状态/类型精确筛选；游标由 Controller 绑定筛选条件，不在浏览器伪造分页。任务详情保存项目、工单、运行编号及类型到深链接，刷新后读取同一记录，不转用其他 API，不把运行编号当 Trace。Agent Loop 详情可回到原工单查看 V9 的真实输入、输出、代码、事件和测试证据。

`GET /api/v1/enterprise/solo-dev/task-center/capacity` 读取 Controller 当前准入快照。PostgreSQL 模式展示跨项目统一的活动/运行、当前登录主体活动及显式项目活动/运行；活动=排队+运行，按后端返回限额和时间，既不是整个企业平台吞吐、也不是预计排队时长。OSS 模式只展示明确项目的本项目可确认活动/运行，不假装存在横跨实例、跨项目、每人全局限额或全局并发控制；无数据不是零。旧 Controller 不支持容量接口时仍可读取现有任务列表，容量明确未确认。

Agent Loop `POST .../collaboration/cancel {runId}` 仅允许后台已核验身份对同一工单/项目/运行提出明确取消；无 actor 客户端覆盖。排队或无活动操作的取消可能即时确认；当前有操作租约的运行显示「取消待确认」，等安全检查点/租约而不是宣称已中止上游模型。取消、请求人、请求/确认时间及事件均从实际回执读取；回执不明仅刷新同一 run，不自动重发、重跑，已发生的调用/证据不会被回滚。被取消的候选不允许跳到审核/交付，需人工按新工单处理。容量数字只用于观察，实际提交仍以后端原子准入判定为准。无模型训练、无任意外部执行、无主分支合并、无生产部署。

### 5.17 具备真实代码来源链的受信编辑试点（V11）

独立项目 `pytimeparse-edit-pilot` 使用服务端显式预配置、固定原始 MIT GitHub 基线及独立验收。新策略 `trusted-edit-action-v2` 先观察实际原始测试与源码摘要；只允许真实模型选择已审阅的动作枚举（使用 Fraction 精确累计或转人工），最多三次，禁止任意模型代码、仓库、路径或命令。模型输出通过安全结构校验后才可交给固定工具；工具回执含实际新 Git 提交、树、路径、编辑前后 SHA-256、实际差异摘要及有限操作数量，不冒充模型自由写出的代码，也不宣称该工具已经执行测试。候选随后通过另一独立测试环节，返回实际验收和原项目回归测试结果。原始测试观察与后续独立重复基线可具有不同运行耗时和输出摘要；只核对真实测量事实。

工作台保留原 Agent Loop 任务入口，但以三页签展示实际流程、源码差异、调用链；不要求五个角色、不虚构额外模型评审。调用链显示原始测试、实际动作、受信编辑工具和独立候选测试等实际事件。新候选未生成时不展示虚构提交或代码；工具已生成但测试未完成时明确标注未经验证；真实失败或不确定仍不可进入审核或交付。全部证据通过后，仍需现有独立具名人工审核冻结版本，原审核人显式受控交付并读回隔离 bare 镜像引用；未知只重读，不盲重放。此试点不是通用自主编码，不上传上游、不合并主分支、不部署、不训练权重。原 V9 参考补丁策略独立保留。

### 5.18 Agent Loop 独立工作台体验（V15）

具名 GitHub 真实验收工单默认打开独立页面，避免大型浮层堆叠卡片。原侧滑工单详情仍可显式切换，旧深链兼容；仅保留项目、工单和显示模式到 URL，不持久化另一份任务真相。工作台使用按当前身份/Controller/项目/工单作用域读取的单工单实际回执，拒绝错工单与跨范围交付回执；权限失效隐藏旧内容。工作台固定顶部显示实际工单目标、状态、下一步及真实责任角色，已审核或已隔离交付的权威工单状态优先于历史模型成功状态，缺回执不确认发布，不提示重复冻结。排队、取消待确认、阻塞、未知与真实交付分别显示。

主区按执行过程、代码与测试、实际调用链、审核及交付、工单记录单独呈现选中详情；支持键盘切换，窄屏使用单栏。可信编辑四步骤只展开所选真实阶段（原始事实、模型动作、实际编辑回执、独立测试），后续空阶段不伪造；旧证据先行策略保留实际角色选择和纠错。统一差异仍来自真实Git，保留独立前后测试值；完整SHA、模型标识和操作回执使用次级展开、精确复制。已确认的本地隔离交付不等于生产发布，也不新增任意执行、训练、网关或 Worker 在线宣称。
