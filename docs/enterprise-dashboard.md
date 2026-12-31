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
  - 非管理员会话仅允许 `me`、`session/token`、`endpoints`、`endpoints/*/v1/chat/completions`，其余管理接口要求 dashboard level 3；
  - 请求体上限 128 KiB（chat completions 为 4 MiB），超限返回 413；
  - 上游不可达/连接中断返回 502，不自动重放写请求；
  - 响应统一 `Cache-Control: no-store`。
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

## 3. 中间件校验与降级策略

`src/middleware.ts` 对 WeCom 会话的 `/api/v1/me` 校验分为两类：

- **经过 Controller 代理的路由**（`teams` / `workers` / `humans` / `managers` / `tasks` / `enterprise` 等前缀）：不再重复调用 `/api/v1/me`。这些请求会把会话自己的 `ates_` token 转发给 Controller，Controller 每次调用都会重新认证并复核 Human 绑定/离职状态。
- **Dashboard 本地路由**（`audit` / `speech` / `storage` / `avatars` / `skills` / `mcps` / `setup` / `observability` 等）：中间件校验 Controller `/api/v1/me`，并按 10 秒 TTL 缓存结果（`src/lib/wecom-identity-cache.ts`），避免每个本地请求都多一次 Controller 往返。

失效/降级策略：

- `/api/v1/me` 返回 401/403、或返回的 `name`/`permissionLevel` 与会话不匹配：立即驱逐缓存并返回 401，要求重新登录；
- 上游超时/网络错误/5xx：返回 503（fail closed，不提供 stale-if-error 窗口）；
- 退出登录、重新扫码登录换会话时主动驱逐对应会话缓存；
- 权限变更在本地路由上最多延迟一个 TTL（10 秒）；Controller 代理路由实时生效。

## 4. 企业版页面的数据刷新与按钮显示

- 企业版列表/组织类查询使用短 `staleTime`（默认 10 秒，与全站 QueryProvider 默认一致），不再每次切换页面都重新请求；「刷新」按钮会失效整个企业查询族。
- 「获取临时 API 令牌」按钮依据 `session.mode` 与 dashboard 管理员级别显示：WeCom 成员会话以及 level 3 的管理员会话可见（后端契约对所有已认证调用方开放 `POST /session/token`）。

## 5. 直接使用 `/api/v1` 入口（可选）

若部署选择不经过 Dashboard 同源代理，需要在反向代理/网关把以下路径转发到 Controller：

- `/api/v1/enterprise/*` → Controller `/api/v1/enterprise/*`
- `/api/v1/im/*` → Controller `/api/v1/im/*`（IM 页面同源代理走 `/api/agentteams/enterprise/im/*`，平台回调 `/api/v1/im/webhook/<id>` 仍需要网关可达 Controller）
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

## 6. 已知限制（与 `docs/design/enterprise.md` 呼应）

- 后端设计文档已说明：MCP 工具授权目前仅存储策略、未接入实际调用执行链；弹性伸缩仅保存策略、无扩缩容执行器（`EvaluateAutoscale` 无副作用）；云 VPC / 远程 Agent / 自定义镜像为本地元数据/Mock；无 URL 目标的 Endpoint 仅在显式 mock 模式（`AGENTTEAMS_ENTERPRISE_MOCK=1`）返回本地 mock 响应，否则返回 502。相关页面在接入真实执行器前应按「仅登记 / 本地 Mock」理解，不作为生产可用的完整能力宣传。
- 企业状态保存在 Controller 单文档 `enterprise/state.json`（本地测试为内存），尚未纳入 CRD/Reconciler 体系；企业会话保存在 Controller 内存，多副本或重启会导致会话失效（需重新登录），部署时请约束 Controller 单副本或使用会话粘滞。
- Dashboard 会话同样保存在单进程内存：容器重启需要重新登录；`DASHBOARD_SESSION_SECRET` 必须配置（≥64 字符）否则多用户登录 fail-closed。
- 旧的 `matrix + wecomUserId` 会话形状只用于兼容，新登录统一写入 `wecom` 类型；其实际有效期仍受 Controller 内存会话生命周期约束。
- WeCom mock 模式需同时设置 `AGENTTEAMS_ENTERPRISE_MOCK=1` 与 `AGENTTEAMS_WECOM_MOCK=1`（与真实凭据互斥）；仅用于本地验证，未指定 `user` 时默认选择已同步的活跃非管理员成员（否则非管理员 mock 用户），不会默认管理员登录，禁止在生产配置中启用。
- 若网关未转发 `X-Forwarded-Host` / `X-Forwarded-Proto`，WeCom 登录回调默认地址可能与实际外部域名不一致，请显式配置 `AGENTTEAMS_WECOM_REDIRECT_URL`。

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
  src/components/dashboard/sections/enterprise/im.test.tsx 
npm run typecheck
npx eslint <modified files>
```
