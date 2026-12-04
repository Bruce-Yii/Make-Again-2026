# 认证与安全

本指南用于修改后端认证机制、provider、Session 实现、角色授权、admin 操作或可信内部触发器。
普通前端接入现有登录/注册能力，读取 [前端认证接入](frontend-auth.md) 的输入、用户字段和会话示例；项目 README 只提供简介和文件入口。

## 登录触发与身份边界

认证接入时机与需求澄清遵循 [默认认证与数据边界](../SKILL.md#默认认证与数据边界)：用户明确要求账号功能，或经必要澄清确认采用应用账号后才接入；已有明确方案或可复用认证时直接遵循。公开共享业务与 `public-file` 上传/读取无需身份，私密或个人隔离需求不因身份方案未定而降级公开。

登录方式与反问选项遵循 [SKILL.md 的目标端限制](../SKILL.md#默认认证与数据边界)。后端存在某个 provider 或 token 接口，不代表当前目标端可以使用该登录方式。

## 身份来源

生成应用使用该应用 AppBase（Appwrite）Project 的 Auth 用户与 Session，不复用 QMuse 平台登录。

`auth/routes.ts` 使用 AppBase Users/Account 完成用户名密码认证；`auth/user.ts` 验证 Runtime user/JWT、重新读取账户并从服务端 labels 构造 principal/admin；`http/middleware.ts` 将可信身份写入上下文。`user_auth` 仅保存外部 provider 映射，不是业务账号或密码表。

登录方式遵循目标端限制。手机号及小程序 provider 使用已有验码/provider 与 Custom Token → AppBase Session 桥接；该桥接不授权另建管理员 credential、Session 或业务 Bearer 协议。未来架构设想不作为当前生码依据。用户明确要求替换平台认证时，说明现有技能的支持边界，按该需求单独设计和验收，不借普通后台需求隐式替换。

## 路由分组

在 Hono composition 中明确显示授权边界：

- **public**：health、认证入口，以及明确配置 public 的业务 CRUD、公开文件上传和读取；
- **authenticated**：通过现有 `authenticateSessionUser` 校验有效 AppBase Session 对应的 Runtime user/JWT，并确认账户 ID 匹配；
- **admin**：authenticated，再经 `requireRole('admin')` 校验服务端账户的 `admin` label；管理员扩展使用 `registerAdminRoutes`。组织者、审批者等业务权限另行服务端校验，不等同于管理员身份；
- **internal schedule/event**：必须同时验证可信 Runtime 环境与平台 trigger signal；在普通 HTTP 路由之外分发，缺少 handler 时 fail closed。

Function 的 `execute: ["any"]` 只放开平台调用 envelope，不能让普通 Hono 路由自动公开。

Hono 会按注册顺序执行匹配的中间件。管理员业务路由必须经过既有 Session 与 admin 校验，不能在认证前另挂一组管理接口。支付/第三方回调保留自身验签协议，不充当管理员入口。通过完整 `createApp` 测试实际挂载路径，不能只测独立子路由。

## 可信输入与不可信输入

不得从 request body/query 接受以下字段作为授权依据：

```text
userId ownerId creatorId modifierId roles permissions
databaseId projectId endpoint bucketId
admin schedule event internal
```

身份必须来自已验证的 AppBase Session 对应账户和可信 Function Runtime context。受保护的身份字段由可信业务代码填写，audit field 由数据库包装按可信身份自动填充；新行权限固定为 `[]`。

## 数据库能力

- 业务 `ctx.db` 提供当前数据库内所有 Schema 业务表的五种服务端行操作（含 disabled/internal 业务表，排除 user_auth、qmuse_files、qmuse_file_operations）。public/authenticated/admin/false 仅决定接口暴露及入口身份要求；角色、审批资格、支付和状态等操作权限由可编辑 `service.ts` 实现，在副作用前完成。通用 CRUD、repository 和数据库包装不推断记录权限、不自动过滤或赋值归属字段。保留字段白名单、审计字段填充及空行权限；禁止事务和表管理。按目标表应用字段白名单和审计配置；没有运行时 Policy.access、单表限制或 ownerId 特殊处理。
- 底层 TablesDB 使用 Function 服务端 Key；Session/JWT 只验证身份，不作为数据库 ACL 凭据。公开操作的 `ctx.userId` 可以为空。
- 表权限及新行权限固定为 `[]`，关闭 rowSecurity，阻止客户端直连。公开和受保护接口的差别由函数入口与业务授权控制，不能通过 FormAuth 重新开放数据库。
- auth、文件内部服务使用独立能力；不能将无限制管理客户端放入普通 domain Service。此限制约束正常生成与业务扩展，不是恶意服务端代码沙箱。

## 密码与会话

密码校验、Session 建立、恢复及退出复用现有认证服务和 Cloud Client，不自行实现密码哈希、token 签发或刷新协议。认证响应保留 `cache-control: no-store`，密钥、credential/token hash 和内部映射字段不得进入响应或日志。

当前脚手架的用户名密码 credential 在注册和登录时统一要求密码长度为 8-32 个字符。AI 创建或调整对应前端表单时，必须采用相同的 8-32 位校验和明确提示，并与 Function 的 `PASSWORD_POLICY_FAILED` 契约保持一致；不要额外推导大小写、数字、特殊字符等复杂度要求。该规则只适用于当前 password credential，不扩展到 OTP、OAuth、Passkey 等其他认证方式。credential-specific 代码应保留在 create-once 业务文件。

## 脚手架认证契约

当前模板不生成 `auth/application.ts`，`app.ts`、`http/context.ts` 和 `http/middleware.ts` 实际依赖 `auth/user.ts` 的 `authenticateFunctionUser`、`requireFunctionKey` 及 `UserPrincipal`。修改认证时先检查这些真实导出和消费者，不能照旧说明编造不存在的契约。不要编造 `auth/application.ts`、业务 Bearer 或独立 refresh-token 契约。

有依赖的开发机/CI 运行 Function typecheck，并分别验证当前 public register/login/Alipay login 与 authenticated/admin route；不要把当前模板尚未生成的 refresh 或业务 Bearer 认证写成已存在。不得添加本地 `declare module "@qmuse/cloud-client"` shim 来掩盖 Runtime package 缺失。

### 修改认证实现时的前端契约

前端接入契约与用户名密码示例统一在 [前端认证接入](frontend-auth.md) 维护；项目生成的 README 不再承载该契约。
修改认证实现时，保留该契约中的 `register → login`、会话恢复、退出清理和 401/服务异常区分；若有意变更公开行为，同步更新契约并按下文「行为测试」验证调用方。已有应用自定义过认证时，以实际公开导出及其测试为准。

### 原生 HTTP 认证与会话恢复

外部手机号验码成功并保存响应凭证后，直接 `await authService.restoreSession()` 重新读取账号和当前会话，返回账号才进入已登录状态，返回 `null` 展示登录表单。读取失败的重试、`user_session_already_exists` 分支也使用此方法，不再次验码。`getCurrentUser()` 可能返回初始化时缓存的 `null`，不能用于该步骤；`refreshSession()` 刷新已有会话，不用于外部验码后的账号恢复，不应先刷新、忽略异常再读取缓存。

手机号等原生 HTTP 认证请求必须复用 `@qmuse/cloud-client/web` 的 `createWebSessionBridge()`；携带 `getSessionHeaders()` 并保留 `credentials: 'include'`，响应返回后先 `observeResponseHeaders(response.headers)`，再恢复 SDK 会话、读取账号。无新响应头不清空旧凭证，不读取 HttpOnly Cookie、不记录凭证；不重复创建验码已建立的 Session。401 才按未登录处理，网络、5xx 和账号格式错误保留真实原因；验码后读取失败仅重试读取，已有会话先恢复，不自动删除。

空姓名账号按“内部邮箱用户名 → trim 后的非空姓名 → user_ 加用户 ID 后八位”生成显示名，缺少有效 ID 仍拒绝。临时预览域名改变会使旧 origin 的 localStorage 凭证不可读，Session 未过期也不保证跨域名免登录。不将作品临时 vendor SDK 或 Vite alias 固化进模板。

## 自定义后台的数据库边界

授权通过后调用 `getServiceContext(c)`，内部数据库操作不受公开 CRUD 开关限制，同一上下文可以跨业务表操作；不向普通 Service 暴露原始管理客户端，不通过放开公共 CRUD 或强转 SDK 类型解决内部写回。

### 内部写回与公开 CRUD 权限

模板 0.3.0 起，`api.json` 的 `operations/access` 只决定公开接口和入口身份要求：public 允许匿名，authenticated 验证 Session，admin 另验服务端 admin label，false 不生成接口。业务 Service 在任何读写入口根据实际需求判断权限，通用数据层不以 owner、创建者或其他字段推断授权。不新增通用权限引擎或“允许访问”占位函数。

公开 PATCH/DELETE 关闭时，已获业务授权的流程仍可通过同一生成 policy 的 `getServiceContext` 调用 `ctx.db.updateRow()`、`deleteRow()`，无须建立内部操作策略。仅检查登录不等于完成业务授权；列表的数据范围、读取、更新、删除以及查询/重试/清理入口应遵循实际业务规则，在写库或外部调用前判断。

以下是按审批资格和支付状态授权的 Service 示例。Schema 应包含示例使用的业务字段；`reviewerId` 由可信业务流程维护，不能允许普通修改接口通过请求体自行指定审批人。`generate` 由业务注入，测试时替换外部分析服务：

```ts
import type { ServiceContext } from '../../core/service-context.js';
import { databaseId } from '../../core/clients.js';
import { HttpError } from '../../http/error.js';

export async function analyze(
  ctx: ServiceContext,
  rowId: string,
  generate: () => Promise<{ resultUrl: string }>,
) {
  if (!ctx.userId) throw new HttpError(401, 'UNAUTHORIZED', 'Authentication required');
  const target = { databaseId: databaseId(), tableId: 'jobs' as const, rowId };
  const job = await ctx.db.getRow(target);
  if (job.reviewerId !== ctx.userId) throw new HttpError(403, 'FORBIDDEN', 'Approval permission required');
  if (job.paymentStatus !== 'paid') throw new HttpError(403, 'PAYMENT_REQUIRED', 'Payment required');
  const result = await generate();
  return await ctx.db.updateRow({ ...target, data: { status: 'done', resultUrl: result.resultUrl } });
}
```

这里允许有审批资格的用户更新别人创建的记录，创建者没有审批资格时同样拒绝。审批字段只是此业务示例，不要求所有应用建审批表或复用这套规则。业务的删除/清理方法在自身权限判断通过后也可 `await ctx.db.deleteRow(target)`；不通过开放公共 CRUD 获得内部写入能力。仅写服务端计算并符合字段白名单的数据，不直接展开透传请求体，持久化失败不能返回成功。

行为测试使用完整 `createApp().request()`，保留真实 `getServiceContext` / `createDomainDb`，仅替换底层 Account/TablesDB 和外部服务。覆盖接口身份拒绝、业务无权限时无写入及外部调用、获业务权限的跨创建者操作成功、公开写接口关闭时内部连续更新/删除成功、写回失败不返回成功。

### 存量脚手架迁移到 0.4.0

更新 CLI/技能不自动更新已有源码或部署。旧 `access: owner` 通过现有配置诊断提示迁移，不转换成 authenticated 或 public。`ownershipField` 已移除，旧配置返回 `OWNERSHIP_FIELD_MIGRATION_REQUIRED`。只保留 creatorId/modifierId 自动审计；ownerId 不再是框架约定，已有 Schema 列和数据不自动删除。`init/generate` 不覆盖已有 create-once 基础文件、业务 Service、路由和测试。

1. 保存当前源码与测试，识别已有配置、CRUD 和自定义入口依赖的自动过滤、归属检查及赋值；将需求中的真实权限和必要的数据填充明确写入业务 Service，再显式将旧 owner 配置选择为 authenticated、admin、public 或 false。检查旧 ownershipField 字段是否仍有业务用途及客户端写入边界，再显式移除配置；其余已声明列按普通业务字段生成，不通过删物理列完成本次迁移。不要只批量替换配置字符串。
2. 在隔离临时目录用已迁移的同一 Schema/API 配置生成新版脚手架，作为源码对照。合并 `src/core/domain-db.ts`、`src/http/context.ts` 等基础文件改动，保留现有扩展；新版 createDomainDb(db, userId)、getServiceContext(c) 不再接收 Policy，字段白名单和审计配置由生成的 core/tables.generated.ts 按目标表提供。
3. 原项目使用新版 CLI 执行 `generate --all --dry-run` 审查后再生成（宿主 CLI 的每条 `qmuse-cli hono ... --json` 命令仍单独执行）。同步更新 CRUD、repository、路由、全量业务表元信息和类型；不将新通用 CRUD 与尚依赖隐式授权的旧 Service 混用。生成文件 drift 明确合并，不直接用 `--force` 丢弃修改。
4. 检查保留的 `service.ts`、路由、内部/定时触发器和测试，删除 XxxPolicy 导入及旧 policy 参数：授权明确放在业务层、写入所需字段显式计算，Session/admin 入口仍生效。生成器不推断权限、不强制 owner 字段/索引或自动添加审计列；已声明的审计列仍须为可选 `string(36)`。
5. 修改旧 create-once 测试中依赖自动权限的断言，覆盖实际业务规则以及上面的 HTTP 场景。完成类型检查、构建及行为测试后保存、部署并回读验证；未部署不能声称线上已生效。

## 管理员后台

- 前端登录、恢复和退出使用现有 `authService`；`user.role` 仅控制界面，服务端必须重新校验 Session 与账户 labels。管理员业务接口放在 `routes/custom.ts` 的 `registerAdminRoutes` 中（实际路径前缀 `/api/admin`），不另建 `/xxx-admin/login`、token header 或绕过认证的挂载链路。
- 业务配置、用户资料及组织者/审批者关系可以建业务表，但不得把业务表中的角色、用户名等替代 AppBase 管理员判定。管理员密码和会话不得另存业务数据库，包括改名后的 credentials/sessions 表。
- “固定 admin”“唯一超管”表示账户数量或访问范围，不是独立认证协议。使用 AppBase 用户并由具备权限的操作者通过平台用户管理配置 `admin` label；若还需限制唯一账号，在既有 admin 校验之后增加服务端账户限制，不以用户名匹配替代 label 校验。不能让首次访问、公开注册、默认密码或普通用户请求自动授予管理员。
- 缺少管理员账号或 label 时，保留后台鉴权和业务代码，明确尚需配置的账号/标签；不以自建认证、硬编码初始密码、放开 CRUD 或直连原始 admin client 来跑通页面。改密码等需求先核对现有公开契约，能力缺失时说明缺口，不编造 SDK 方法或密码表。
- 存量应用已有自建认证时，识别其表、路由与调用方，说明迁移范围；普通业务修改不自动删表、清会话或覆盖认证文件。只有任务包含迁移时才切换前后端调用，并单独处理旧凭据和数据。

验证实际 `createApp` 挂载链路中的匿名拒绝、普通用户拒绝、可信 admin 成功；伪造 username/role/header 不得提权。管理员一次完整登录并连续两次保存成功，才覆盖新增与更新；测试不能把受限数据库替换成任意接受操作的 mock。

## 密钥

用户配置的业务 secret 只能来自 Runtime environment variable。必需配置使用 `src/core/env.ts` 的 `requiredEnv(name)`；首次使用先检查文件是否存在，旧 CLI 新建项目及存量项目按 [统一业务错误](workflow.md#统一业务错误) 中的兼容步骤补齐后再导入，缺失时的错误协议也见该节。按实际业务需要配置密钥，不得为管理员后台另建认证签名和 token 体系。

平台函数运行凭据与业务 secret 分开：复用 `requireFunctionKey(headers)` 从可信运行时请求头 `x-appwrite-key` 读取，缺失沿用 `FUNCTION_CAPABILITY_UNAVAILABLE`。不要读取或生成 `APPWRITE_FUNCTION_API_KEY` / `APPWRITE_API_KEY` 充当平台身份，也不要求用户手动配置平台运行密钥。业务 Service 沿用请求内 `getServiceContext(c)` 提供的受限数据库能力；后台任务使用已支持的内部执行入口和当次可信凭据，不把请求凭据或上下文保存在全局定时循环中。

```bash
qmuse-cli cloud set-secret "EXTERNAL_SERVICE_API_KEY"
```

```bash
qmuse-cli cloud list-secrets
```

示例名称按实际集成替换，第一条命令的值只能通过平台敏感信息交互收集。不得 echo、打印、持久化、写入测试日志，也不得把值加入命令、`.env`、Schema 或源码；只有明确授权的纯本地流程才可以使用 gitignored secret file。

## 行为测试

前端认证接入至少验证以下可观察行为，可用 facade mock 检查调用顺序和状态；真实 Session、Cookie/JWT 传递与云端隔离仍需 E2E：

- 新用户仅注册成功时，保持未登录，不调用认证成功回调或私有 CRUD；有旧 Session 时注册不切换成新账号。
- 选择注册后自动登录时，按 `register → login → 已登录状态 → 私有 CRUD` 执行；登录未完成或失败时不进入后两步，注册失败时不执行登录。
- `restoreSession()` 返回 `null` 或退出登录后，不从注册结果或旧缓存恢复已登录状态。
- 首访无 Session 时只呈现登录/注册入口，不发起私有 CRUD，也不把未登录呈现为网络加载失败。
- 新模板中已登录后的私有请求按 `UNAUTHORIZED` / `IDENTITY_BINDING_INVALID` 等明确身份错误码回到未登录状态，统一 HTTP 400 本身不触发退出；兼容旧应用的 401。原生 Account/Session 接口仍按其既有 401 语义处理；网络、超时和 `INTERNAL_ERROR` 等系统错误保留真实原因，不清理会话。
- 同标签页或已收到跨标签页通知的身份变化会使 SDK 的旧身份边界失效，旧请求可返回 `AUTH_STATE_CHANGED`，但不会自动清除组件中的列表、编辑弹窗或预填值。页面须主动移除旧私有状态与任务；公开 `getCurrentUser()` 只能辅助判断原身份缓存已失效，不能确认新身份。存储通知本身不授予身份；显式 `restoreSession()` 或重新登录成功后才加载当前用户数据，不能在新账号下自动重投旧写入。通知未送达时，还须处理当前私有请求收到的认证拒绝。`refreshSession()` 不能替代外部身份切换后的恢复。
- 使用 React Query 等页面缓存保存私有业务数据时，查询键、失效键与 mutation 归属包含可信 `user.id`，覆盖设置、列表、详情和下拉选项；身份切换重置表单和分页。迟到回调绑定发起时的用户与操作，不能清理新账号的状态。验证新账号请求尚未返回时也不呈现旧数据或预填值，且普通业务校验失败不会被误判为身份变化。
- 退出请求因网络等异常未确认时，先隐藏私有数据并保留退出未确认的状态；通过只读 `restoreSession()` 核对当前会话后再继续，不能仅因本地缓存为空就宣称已在服务端退出。
- SDK 的预期账号条件用于拒绝身份变化，不提供身份；明确匿名意图使用内部非空 `@anonymous`，服务端公共文件入口也需保留核对。不要从页面手工伪造这些头。
- 迟到响应或身份拒绝不撤销已完成的服务端写入，应先核对原结果。包含这些修复的 SDK 和 Function 模板必须实际分发并被应用采用；技能更新不等于运行时已升级。
- 用户名密码注册和登录均接受 8 位与 32 位边界值；0/7/33 位在调用 AppBase 前返回 `PASSWORD_POLICY_FAILED`，前端提示与该范围一致。

按本次改动选择当前模板的实际行为测试，不为普通界面变更扩充整套认证测试：

- 涉及的 public register/login/provider login 保留公开契约；
- 缺失、无效或过期的 Session/JWT 被拒绝，Runtime user ID 与账户 ID 不匹配时被拒绝；
- 依据业务角色/审批/支付等规则验证允许和拒绝；获授权的跨创建者操作成功，创建者没有业务资格时拒绝；客户端角色/审批/审计/permission 字段不能自行扩大权限；
- 管理员接口匿名请求失败，已登录但无 `admin` label 的用户失败，具有服务端 `admin` label 的账户成功；请求体、前端缓存角色或伪造身份头均不能替代服务端校验；
- 退出后失去当前会话访问权，不存在另一套管理员 token 继续授权；
- 涉及 internal 时，伪造 schedule/event header 被拒绝，缺少 handler 时 fail closed；
- response/error/log fixture 不包含敏感字段。

平台认证、数据库权限、Functions 和 Storage 的实现细节，以本指南、CLI diagnostics、当前安装包的类型定义和真实 AppBase E2E 结果为准；这些来源未覆盖的行为不得猜测。


## 当前用户头像

`CloudAuthUser` / `PublicUser` 返回 `{ id, username, role, avatarUrl }`。头像优先使用账户 `prefs.avatarUrl` 中有效的 HTTPS 地址，缺失或无效时按账户 ID 的 FNV-1a 32 位哈希，从固定的 7 个默认头像中选择。不要依赖 `window.__TERN__.user`，也不要向页面透传全部 prefs。

页面必须用 `user.avatarUrl` 渲染头像图片，仅在 URL 缺失或图片加载失败时用 `username` 首字母兜底；手机号账号与账密、小程序账号遵循相同规则。

自定义头像复用上传链路：先调用 `fileService.upload({ resource: 'user-avatar', file })`，再调用 `authService.setAvatar({ fileId: uploaded.id })`。资源公开可读，仅接受不超过 5 MiB 的 JPEG、PNG、WebP；沿用 Web/H5、小程序文件描述及上传适配器，不另写字节上传实现。

`PUT /api/user/avatar` 必须经过 Session 认证，仅接受 `{ fileId }`。Function 验证文件已 READY、属于当前用户且资源为 `user-avatar`，生成稳定的公开 HTTPS URL，保留其他 prefs 并写入 `avatarFileId` / `avatarUrl`，返回 `{ data: CloudAuthUser }` 并设置 `Cache-Control: no-store`。用户 ID 来自可信认证上下文，客户端不能指定其他用户或任意头像 URL。上传完成时还要检查存储返回的实际 MIME 和大小。

仅支持更新，不提供清除头像接口。更新成功后客户端替换当前用户缓存，失败保留原状态；其他设备恢复或刷新 Session 后读取最新头像。更换头像不自动删除旧文件。

已有项目的认证和文件代码为 create-once，升级 CLI 不会自动覆盖。启用自定义头像前，须迁入新路由、用户转换及文件策略并更新 Function；缺少新接口时明确报错，不回退到客户端直接写 prefs。旧云函数缺少头像字段时，新客户端仍补齐默认头像。
