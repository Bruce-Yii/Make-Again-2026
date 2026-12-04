# 端到端工作流

常规接入先使用 SKILL.md 的主路径。本指南用于已有 Schema 演进、部分初始化、复杂业务和路由扩展；按任务核对相应流程，不是普通 CRUD 的额外必读步骤。

## 0. 先检查权益并启用

确认需要云服务后，在读取项目文件、设计或写业务 Schema 之前独立执行：

```bash
qmuse-cli cloud enable --json
```

命令不依赖工作区或 Schema，不运行 Hono Runtime，不生成代码。已有有效 dev binding 时复用；未开通时只读检查权益并暂停确认，继续后在空间锁内重新校验状态与权益并创建 binding。已释放则返回 `CLOUD_SERVICE_RELEASED`，不会恢复或重建，也不自动调用 recover；只有用户明确要求恢复，才按 [独立恢复入口](cloud-runtime.md#独立恢复入口)执行并等待确认。只有返回 `ok:true, status:enabled, enabled:true` 才进入下一节。取消后不在同轮重试，也不改用 `hono init` 绕过；权益阻塞时不要先写 Schema 或虚报云服务可用。

## 1. 了解现有业务与接入状态

已有共享绑定的接入先按 [共享云服务接入](shared-cloud.md) 核对共享上下文与结构；其余接入阶段判断沿用本节。

启用成功后，先用文件读取工具了解已知项目入口、`package.json` 和与需求相关的业务代码。前端业务状态决定建模与接入范围：只有模板时依据需求设计；已有业务时先理解数据结构、交互和当前存储方式，保留既有功能，再确定需要云端承载的部分。应用创建时间或是否已有页面不决定 Hono 是否已接入。

独立核对 Hono 接入状态，结合已有配置、源码及生成记录判断。相关产物包括：

```text
.qmuse-hono/schema.json
.qmuse-hono/api.json
.qmuse-hono/manifest.json
functions/qmuse-cloud-api/
src/services/cloud/
```

首次接入时，这些产物是后续建模与 CLI 生成的结果，不是前置条件。已有 Hono 接入时，读取现有 Schema、API 策略、manifest 和相关自定义代码，按需求演进；已有部分配置或产物不完整时，先核对初始化与生成进行到哪一步，再按 CLI diagnostics 处理，不因单个文件不存在就重新建模或初始化。enable 成功只证明 dev binding 可用，不说明本地接入阶段。

确认 `@qmuse/cloud-client` 是否已经存在。平台 `validate_project` 的云服务分支依次执行 Schema 预检、静态分析、Function 原目录增量依赖准备和声明的 check，与根项目 check 并行调度；独立 `hono check` 的依赖条件按深度检查章节处理。不得为了猜测部署是否可行而手工安装依赖。

首次接入且尚未写入 Schema 时，用 `read_file` 等文件读取工具检查已知项目文件；不要先运行 `ls` 等普通 Bash。dev binding 已存在但 Schema 缺失会触发平台 Schema 安全门禁，应先用文件写入工具写完整真实业务 Schema，再进入 Hono 命令流程；不要用占位 Schema、旧 cloud init 或普通 Bash 绕过门禁。已有接入的 Schema 异常不能按首次接入直接覆盖重建。

Musepub 应用沙箱可能无法访问公网。Hono CLI Runtime 注入只保证 `qmuse-cli hono ...` 可用，不代表生成的 Function 依赖已经准备完成；平台校验前会在 Function 原目录准备依赖；最终交付另对实际源码包安装开发依赖并构建，AppBase 部署按本次产物命令安装生产依赖。不要探查包管理器内部实现，也不要反复尝试不同 installer。

## 2. 先建模

首次 Hono 接入，无论前端只有模板还是已有业务，都先把真实业务 Schema 写入 `.qmuse-hono/schema.json`，不得添加演示表或占位表。首次 `init` 前至少应有一张真实业务表，`functions` 应省略或为 `[]`。已有 Hono 接入基于现有 Schema 与 API 策略调整；已有 READY 基线新增表时，在写真实 Schema 前执行下一节的候选预检。明确实际业务权限与路由暴露策略后，再配置或调整 `.qmuse-hono/api.json`。

每条 `qmuse-cli hono` 命令都必须作为一次独立 Bash 调用执行，不得使用 `&&`、`;`、管道或包装脚本串联。

首次 Hono 接入，写入真实业务 Schema 后执行：

```bash
qmuse-cli hono init --json
```

完成 enable 并写入真实 Schema 后，Musepub 先执行本地 dry-run 预检，通过后复用 dev binding 并执行真实本地初始化。非 dry-run init 保留缺少 binding 时的旧权益确认兜底，仅用于旧调用兼容，不作为新流程的首次权益检查。内层 `qmuse-hono-cli` 仍然只做确定性脚手架，不访问 AppBase 管理 API、不安装依赖，也不部署。

已有 Hono 接入不例行重跑 `init`；当前版本脚手架需要补齐缺失的外部身份映射 `user_auth` 和文件服务 `qmuse_files` internal 表时，可再次执行 `init`。生成前回读 Schema 与 API 配置，确认两表均存在且配置为 `enabled:true, internal:true`。旧版 Function 若仍含 `auth/rate-limit.ts` 或认证路由引用它，create-once 文件不会自动升级；停止并报告 `AUTH_TEMPLATE_INCOMPATIBLE`，另行制定显式迁移，不得把重复 `init` 当成认证迁移。修复源文件后须保存新版本并核对云端同步，不直接修改已保存版本快照。

只需要检查本地生成计划时执行：

```bash
qmuse-cli hono init --dry-run --json
```

该命令不检查权益、不暂停确认，也不创建或恢复云资源。

## 3. 校验设计

### 已有云服务的 Schema 演进与候选预检

首次初始化、尚无 READY 基线时不需要新增表候选授权。已有 READY 基线时，旧表只能新增 `required:false` 且不声明 `default` 的字段；保留旧表、原字段约束、索引和 `databaseId`，不能以新增表授权绕过不兼容演进检查。

已有 READY Schema 发生结构变更前，或平台返回 `APPWRITE_SCHEMA_PREFLIGHT_REQUIRED` 时：

1. 先取得并恢复最近的完整 READY Schema，再使用 `read_file` 核对 `.qmuse-hono/schema.json`，基于该基线形成完整候选，包含全部旧表、内部表和 Function 声明。工作区若已由平台恢复 READY，可复用已确认的基线；本地 CLI 可用 `qmuse cloud schema export --json` 读取。无法取得 READY 时保留读取阻塞，不能把未确认的工作区文件当作 READY，也不手工猜测 internal 表。
2. 用 `write_file` 写入 `$HOME/tmp/qmuse-cloud/schema-candidate-<唯一标识>.json`；每次候选变化使用新文件名。不要先修改真实 Schema 或依赖新表的业务代码。
3. 单独执行以下平台虚拟命令，不串联 Bash 命令：

```bash
qmuse-cli cloud schema preflight --candidate '$HOME/tmp/qmuse-cloud/schema-candidate-<唯一标识>.json'
```

4. 只有返回 `status:passed` 后，才把同一完整候选写入 `.qmuse-hono/schema.json`，更新 API 配置并继续下述校验、生成和业务实现。平台自动授权候选，无需再次让用户确认；候选、READY 基线变化或授权过期后必须重新预检。

此入口校验 READY Schema 演进规则，不创建 binding、不改真实 Schema，也不部署。`hono validate/inspect` 只做本地结构与边界校验，不能替代候选授权。

候选 preflight 可能记录授权，但不应用数据库资源；只读 `validate` 不记录授权。无需新表授权时，`status:passed` 可以同时返回 `approved:false`，不能把该布尔值当作所有候选的成功门槛。`APPWRITE_SCHEMA_READ_FAILED`、沙箱或网关失败表示基础设施阻塞，不证明字段有错，不因此修改 Schema 或跳过预检。

Schema 修复阻断期间，普通 Bash 仍可能被安全门禁拒绝；使用 `read_file` 读取、`write_file/edit_file` 准备受约束的临时候选，再执行独立虚拟预检恢复。候选文件改写本身不解锁；真实 Schema/授权失败仍须修复。

### 本地设计校验

分别执行：

```bash
qmuse-cli hono validate --json
```

```bash
qmuse-cli hono inspect --json
```

使用 `inspect` 检查启用的表、operation、access mode、resource path、filter 和 sort。只能根据 CLI JSON diagnostics 与 [schema-and-generation.md](schema-and-generation.md) 修正源 Schema/API 配置。不得通过修改生成文件压制错误；刻意保留的 warning 必须说明原因。

不确定生成影响时，先查看计划：

```bash
qmuse-cli hono generate --table orders --dry-run --json
```

不得用 `which`、`readlink`、`--help`、扫描根目录、搜索安装目录或读取 Runtime/CLI 源码来探查 `qmuse-cli hono` 的内部实现。Skill 未覆盖的 diagnostics 应原样报告并停止。

## 4. 生成机械层

迭代时优先逐表生成：

```bash
qmuse-cli hono generate --table orders --json
```

只有逐表审查完所有启用的外部表后，才使用：

```bash
qmuse-cli hono generate --all --json
```

生成器支持 public/authenticated/admin/false 操作组合；internal 表及禁用表不生成 CRUD。普通业务默认 public 共享；authenticated 校验 Session，admin 在 Session 后校验服务端标签；实际操作权限在可编辑 Service 中判断，通用 CRUD 不推断记录权限。false 不生成接口，不影响授权业务内部的数据库操作。

不得手改 `*.generated.ts`、`routes.generated.ts`、`index.generated.ts` 或 `.qmuse-hono/manifest.json`。业务实现应写在 create-once 文件，例如 domain `service.ts`、`routes.ts`、`service.spec.ts`、Function `routes/custom.ts`、auth 模块和前端 `client.ts`/应用 facade。

create-once 只表示 CLI 不覆盖该文件，不表示它的公开契约可以随意改变。修改基础文件前，应检查所有 importer，并保留脚手架依赖的导出。

## 5. 实现业务行为

`init/generate` 的 `result.entrypoints.readme` 是当前项目的简介和入口索引，`generate` 的 `result.entrypoints.resources` 给出本次资源的业务、类型和前端入口。先按需求选取这些文件；说明不重复列出全部字段，具体签名以生成类型和已有业务代码为准。只有本次涉及认证/中间件变更或具体异常时才深入相关基础设施。旧版本缺少说明时使用现有文件，不为获取文档重建业务。

生成 CRUD 支持 public/authenticated/admin 资源。以下能力应写在自定义 service 中：

- 状态迁移；
- 事务与回滚；
- 幂等和 webhook 去重；
- 库存/并发锁；
- 以整数最小货币单位表示金额；
- 通知重试/outbox；
- 报表/聚合；
- 业务字段和审批资格的变更；
- 角色或跨用户策略；
- schedule/event handler。

需要业务测试时，复用生成的 helper 和 TablesDB test double，重点验证业务不变量。

### 数据库查询契约

业务查询优先复用生成的 Service/repository；需要跨表或额外过滤时，沿用生成 repository 的参数形状，通过受限的 `ctx.db` 调用，不新建原始 TablesDB client。数据库 ID 从 Function 的 `src/core/clients.ts` 导入 `databaseId()` 获取，不复制 Schema 的默认值或硬编码运行时 ID。

`queries` 中的字符串必须由 `appbase-node-sdk` 的 `Query` 方法生成，例如 `Query.equal('status', ['active'])`、`Query.orderDesc('$updatedAt')`。不要写成 `'equal("status", ["active"])'`、`'orderDesc("$updatedAt")'` 或对应模板字符串，也不自行拼接或序列化查询协议。`string[]` 类型检查通过不代表这些手写字符串能被数据库识别。查询字段、索引和排序以当前 Schema 与 SDK 契约为准。

需要离线业务测试时使用生成的 TablesDB test double 校验实际查询，保留真实业务 Service 和数据库包装；不能用接受任意查询并直接返回成功的 mock 验证这类行为。

### 业务方法与持续演进

调用链为生成路由 → 领域 `service.ts` → `crud-service.generated.ts` → repository。生成路由负责参数校验和响应映射；`service.ts` 显式提供 `list/get/create/update/delete`，承载业务校验、状态流转、日志和清理。不要通过重复注册 CRUD 路由实现这些修改。

新生成的业务方法使用本域 `service-contract.generated.ts` 导出的上下文类型（如 `OrdersServiceContext`），核心 `ServiceContext` 位于 Function 的 `src/core/service-context.ts`；签名以当前生成类型为准，类型不能代替运行时鉴权和输入校验。其中 `db` 是当前数据库内所有 Schema 业务表的受限数据库能力（排除平台身份/文件表），跨表时按目标表校验写入类型、字段并自动填充审计列，public 的 `userId` 可空，authenticated/admin 的 `userId` 来自 Session 校验，`logger`、`requestId` 来自请求上下文；不包含原始请求、认证头或 Function key。自定义受保护路由使用 `getServiceContext(c)`（`src/http/context.ts`）传入，不从请求体构造身份，也不将请求上下文保存到共享实例。需要特权操作时单独遵循授权边界，不把 admin client 加入普通业务上下文。

新增内部写回时，先在接口及业务逻辑中完成身份及实际角色、审批资格、支付和状态授权，再使用 `getServiceContext(c)`。公开 CRUD 的禁用项不限制内部 `ctx.db`，通用 CRUD/repository/db 不替业务判断记录权限或设置业务字段。字段白名单和审计约束仍保留；旧脚手架按 [内部写回与公开 CRUD 权限](auth-and-security.md#内部写回与公开-crud-权限) 的存量步骤迁移，不为写回新增操作策略。

修改对应方法，并在调用基础 CRUD 前实现所需业务权限与字段赋值，保留审计字段和数据访问约束。例如创建成功日志应放在 `await ...CrudService.create(ctx.db, ctx.userId, input)` 成功返回之后，而不是解析 HTTP 响应。失败继续抛给统一错误处理；有副作用时明确重试、幂等或补偿语义，不能因为后置步骤失败就声称数据库写入已回滚。

后续每轮先读取已有业务方法和测试，保留前轮规则；Schema/API 变化只重新生成机械层和 `service-contract.generated.ts`。业务方法使用生成的输入类型并满足 ServiceContract，签名不兼容时针对诊断修改，不用断言或重建业务文件绕过。可以新增业务方法，但不能删除生成路由依赖的 CRUD 方法。接口暴露仍由 API 配置决定，不因 Service 存在某个方法就自动对外开放。业务输入不同于生成输入时，在边界显式校验和转换；省略字段与显式传 `undefined` 不总是等价，不通过放宽编译选项解决类型诊断。

普通 CRUD、界面或简单日志修改以静态校验及平台统一编译、测试门禁为默认完成检查。用户要求测试，或涉及支付、复杂权限、事务等高风险行为时，再在 `service.spec.ts` 或其他 `*.spec.ts`/`*.test.ts` 中补充针对性断言；保留已有测试，不为每轮修改扩展测试框架或追求覆盖率。需要 HTTP 测试时通过 `createApp({ createAdminDb, createUserAccount, logger }).request()` 验证真实挂载链，只替换底层 Account/TablesDB 等依赖，保留真实 `getServiceContext`、`createDomainDb` 和业务方法；把业务 `ctx.db` 换成无限制 mock 会绕过表/字段/审计约束；还须通过 HTTP 覆盖入口授权和实际业务权限检查。测试只使用替身和必要的假环境变量，不访问真实云资源；基线测试不能代替本次业务验证。

### 统一业务错误

预期的业务拒绝使用 `BusinessError(code, message, details?)`（从 Function 的 `src/http/error.ts` 导入）；配置缺失等内部故障沿用对应 helper 的错误类型，不能全部改成 `BusinessError`。统一处理的异常与未匹配路由均返回 HTTP 400 和 `{ error: { code, message, requestId, details? } }`。前端按错误码处理；HTTP 400 不代表凭证失效，不自动退出、清理凭证或重试。
前端优先复用 SDK 的公开错误类型和字段，保留业务/服务异常的 `code`、`requestId`，不从任意 `message` 猜错误码。路径等参数校验可能在发起网络请求前抛出 `TypeError`，不能仅凭 `TypeError` 或 catch 到异常就显示 `NETWORK_ERROR`。未知异常使用通用失败提示，不直接显示原始错误信息；仅在已有网络状态或传输层证据时使用网络异常提示。

实现前端错误转换前，核对当前已安装 SDK 的公开类型。`requestCloud` 的非成功 HTTP 响应通过异常抛出，不能只在成功返回后判断 `response.status`。当前 `QmuseCloudHttpError` 已提取响应中的错误字段，`catch` 中的对象不是原始 `{ error: ... }` 响应：

| 服务端响应字段 | SDK 异常字段 |
| --- | --- |
| `error.code` | `error.code` |
| `error.message` | `error.message` |
| `error.requestId` | `error.requestId` |
| `error.details` | `error.details` |
| `error.details.variableName` | `error.details.variableName`（先校验 details 的实际类型） |

不要从 `error.details.message`、`error.details.requestId` 或 `error.details.details.variableName` 读取上述字段，也不要把整个异常强转为原始响应类型。仅在实际遇到并确认其他旧格式时增加兼容分支，当前 SDK 的直接字段优先。按已确认的业务错误或系统错误码选择可公开提示；例如 `CONFIG_ENV_NOT_FOUND` 展示固定提示 `请重新发布后重试`，从 `error.details` 校验提取字符串 `variableName`，并保留 `error.requestId`。未知异常仍使用通用失败提示，不因为对象上存在 `code` 或 `message` 就把任意原始消息透出。
资源缺失使用 `BusinessError('NOT_FOUND', 'Resource not found')`，不使用资源专用异常类。需要恢复动作时只捕获明确的业务码，再抛具体错误，例如 `FAMILY_SPACE_NOT_FOUND`；页面仅清理该家庭空间凭证并引导重新加入。未知异常继续传播，由框架返回 `INTERNAL_ERROR` 和通用提示；原始异常留在日志，不把堆栈、SDK 响应或任意 error.message 透出。
旧 `HttpError` 保留调用兼容，其状态码不再决定对外响应。系统保留码 `INTERNAL_ERROR`、`HTTP_ERROR`、`AUTH_PROVIDER_ERROR`、`AUTH_PROVIDER_NOT_CONFIGURED`、`FUNCTION_CAPABILITY_UNAVAILABLE`、`CONFIG_ENV_NOT_FOUND`、`FILE_STATE_UNAVAILABLE`、`AVATAR_URL_UNAVAILABLE`、`TOO_MANY_REQUESTS` 用于诊断上报，业务不复用。函数未启动、超时和进程崩溃不保证统一响应；支付等回调的显式协议响应按既有协议返回。

必需环境配置通过 Function 的 `src/core/env.ts` 中 `requiredEnv(name)` 读取，在实际执行相关业务时调用，不在模块加载时校验。未定义、空串或全空白时抛出 `CONFIG_ENV_NOT_FOUND`，统一返回 HTTP 400、提示 `请重新发布后重试`、`details: { variableName }` 和请求 `requestId`；不返回或记录配置值。非空值保留原始字节，不自动 trim 密钥。可选配置及明确允许的默认值保留原业务语义；已有非空值不符合格式时沿用相应业务校验，不当成配置缺失。不要用普通 `Error`、空串或假配置掩盖必需配置缺失。

兼容旧 CLI 与存量项目：技能更新不代表项目模板已更新。旧 CLI 新建的项目和存量项目都可能缺少 `core/env.ts`，以项目实际文件为准。首次导入前读取 Function 的 `src/core/env.ts` 和 `src/http/error.ts`：已有 helper 时核对并复用，保留自定义逻辑；缺失且已有兼容的 `HttpError` 时，在 Function 的 `src/core/env.ts` 新建以下完整实现，不要求为此升级或直接运行平台内部 CLI：

```ts
import { HttpError } from '../http/error.js';

/** 在配置实际使用时读取，保留密钥原始字节。 */
export function requiredEnv(name: string): string {
  const value = process.env[name];
  if (value === undefined || value.trim() === '') {
    throw new HttpError(503, 'CONFIG_ENV_NOT_FOUND', '请重新发布后重试', { variableName: name });
  }
  return value;
}
```

确认 `HttpError` 支持 `(status, code, message, details?)`，且错误边界保留 `code`、公开提示、`details`、`requestId` 并统一返回 HTTP 400；构造时的 503 用于内部故障分类。保留上面的 `HttpError(503, ...)`，不要替换成 `BusinessError`：后者会让 `describeException` 将配置故障标为 `internal: false`，即使对外响应相同也不等价。已有 helper 若用了 `BusinessError`，仅修正本次配置故障的异常类型并保留其他自定义逻辑。更旧项目缺少该协议时，先按本节末尾的存量错误协议迁移步骤合并，不能只添加 helper 就宣称兼容。`core/clients.ts` 也是 create-once 文件，重新执行 `init`（包括 `--force`）不会覆盖已有文件；仅在本次涉及的必需配置读取处合并 `requiredEnv`，保留其他初始化和自定义逻辑，不批量改写无关文件。

补齐 helper 后，业务文件按实际相对路径导入，并在业务方法内读取：

```ts
import { requiredEnv } from '../core/env.js'; // 路径按业务文件位置调整

// 在业务方法内、调用外部服务之前读取。
const apiKey = requiredEnv('EXTERNAL_SERVICE_API_KEY');
```

前端捕获 `CONFIG_ENV_NOT_FOUND` 时展示 `请重新发布后重试`，保留可复制的 `requestId`；不将其改成网络错误、不自动重新登录或重放请求。核对已安装 SDK 的实际支持：现有系统错误诊断识别需包含该码；旧 SDK 未识别时仍按公开错误字段展示并保留 `requestId`，不得仅因 HTTP 400 清理会话或重放请求，也不宣称已有系统诊断上报。该码只表示运行时缺少配置，不能据此判定同步失败。

涉及上述 helper 或前端错误转换的修改，静态检查之外还要按可用环境核对结果：后端缺配置时的 `code`、公开提示、`details.variableName`、`requestId` 及日志的 `internal: true`；前端进入 SDK 抛错分支后仍完整展示该提示和所需字段。用户要求真实验收时，点击实际页面并将页面 requestId 与接口响应对齐；若只完成类型检查或替身验证，如实说明，不能据此宣称真实展示已通过。

请求内的配置异常继续抛给统一边界。后台/定时任务若必须捕获，使用实际任务 logger 记录结构化 `code`、任务关联标识和执行阶段，任务状态保留失败及错误码；不得使用 noop logger 吞错或把失败状态改成成功。状态查询成功的 HTTP 200 不代表后台任务成功，也不能依赖请求异常边界发现已捕获的任务异常。
存量应用先使用支持统一 400 的 SDK，再审查并合并 create-once 的错误处理、app/入口与 ownership helper，同步替换旧资源异常类引用，重新生成机械层并部署。不能只重新生成就宣称已迁移，也不覆盖自定义业务代码。增加自定义路由负向验证，确认业务码、requestId 与未知异常脱敏，并确认未知异常在统一 400 后仍有日志和诊断。

关联记录的批量清理不能把一次 `list` 的默认分页当成全集。在现有授权范围内，使用完整分页或 SDK 支持的带筛选批量操作，保留 owner 和业务关联键；清理与相关状态更新按业务约定保持原子性，参与操作传入同一 `transactionId`。对此类高风险清理，用跨默认页和配置页的数据量、其他关联对象、其他账号及失败回滚作对照，不能仅凭状态变更成功或少量记录测试认定全部完成。

### 路由与中间件扩展

扩展接口时先区分新增路由与包裹已有路由的中间件：

1. 中间件先于目标路由注册，通过 `await next()` 执行后续处理，再按需要处理响应。前面的处理器直接返回且未调用 `next()` 时，后续相同 method/path 的处理器不会执行；重复注册不能用来包裹或覆盖该接口。
2. 按公共、受保护、管理端或领域内部的作用范围选择入口，明确 path/method 的匹配范围。不能为了复用入口移动鉴权、扩大公开访问或改变既有路由优先级。
3. 响应阶段以实际结果判断成功或失败，不能把 `next()` 返回视为业务成功。扩展逻辑不得重复执行写操作或吞掉原异常；只在确有需求时添加，不强制为每个接口补日志、审计等行为。
4. 有运行测试条件时，实际请求验证扩展逻辑的执行、响应与副作用，覆盖成功、失败、权限拒绝和不应匹配的请求。静态 build/typecheck 通过不证明注册顺序和作用范围正确。

当前脚手架的资源扩展入口是 `result.entrypoints.resources` 中的 `businessRoutes`，对应 domain `routes.ts`。它在该领域生成 CRUD 之前注册，仍经过 Session 鉴权和 body 解析；路径相对 `/api`，不重复写挂载前缀。新增资源下的受保护自定义接口从这里注册，即使实现拆在其他模块或需要调用多个表的 Service，也从所属领域入口接入。

`src/routes/custom.ts` 的 `registerAuthenticatedRoutes(app)` 属于后挂载的独立受保护分组，在生成 CRUD 之后，组内经过自己的 Session 鉴权和 body 解析。它适用于独立接口和这些接口的前置中间件，不能包裹已注册的 CRUD，也不能保证资源下的具体路径优先。`registerPublicRoutes` 与 `registerAdminRoutes` 分别使用公开认证相关、管理端作用范围，挂载路径以 `app.ts` 为准。

具体路径必须先于会匹配它的参数或通配符路径；核对完整 `createApp` 的挂载顺序，不能只看子路由文件。例如先注册 `GET /resource/:id`、后挂载 `GET /resource/action` 时，`action` 会被当成 id；把 action 放到对应 `businessRoutes`，才会先于该领域 CRUD。受保护资源接口不要在 `app.ts` 另行挂载，也不要整体前移带通配 Session 鉴权的分组来修复，否则可能拦截公开 CRUD；公开自定义接口按下述方式组合。存量代码的旧注释不是顺序依据；先核对实际入口，再迁移涉及的注册调用，保留原有业务逻辑与鉴权。


用户明确需要匿名可用的业务自定义接口（如公开列表的计数、搜索）时，公开 CRUD 的配置不会使领域 `CustomRoutes` 自动公开。当前模板没有公开领域注册 hook，按现有 create-once 组合接入：

- 校验和处理器仍写在所属领域 `routes.ts`，另外导出应用自定义的注册函数，例如 `registerTicketsPublicRoutes(app, initialize)`；每条公开路由显式先执行传入的 `MiddlewareHandler<FunctionEnv>`，再通过当前模板的 `getServiceContext(c)` 调用该领域 Service。保留其他受保护注册与业务校验，不复用无限制管理客户端。
- 在 `app.ts` 导入该函数，在既有 `businessApi` 上、`registerGeneratedRoutes` 前调用，并传入 `functionContext(options.createAdminDb)`。此处只增加注册组合，业务处理器留在领域文件；不要给整个 `businessApi` 添加 Session 中间件。路径相对 `/api`，例如 `/tickets/count`，避免被已有 `/:id` 路由先匹配。
- `registerPublicRoutes` 挂在 `/api/auth`，只用于公开认证相关扩展，未初始化业务数据库，不用于上述业务接口。不能因为收到401就公开私有接口、移除鉴权或创建匿名 Session。

例如应用自行定义并导入 `registerTicketsPublicRoutes` 后，在 `createApp` 原有注册点接入；第二行保持原样：

```ts
registerTicketsPublicRoutes(businessApi, functionContext(options.createAdminDb));
registerGeneratedRoutes(businessApi, authenticate, functionContext(options.createAdminDb));
```

验证时请求完整 `createApp`：匿名业务接口应命中实际 Service，原有受保护接口仍拒绝匿名请求，字段约束和平台内部表隔离保留，依赖失败不能返回成功或空数据。重新生成后核对 create-once 扩展未丢失，不为此修改生成文件。

前置不代表允许覆盖 CRUD：不能重复注册生成的 method/path，也不能用宽泛业务路由遮挡 CRUD。已有 CRUD 的业务修改进入 Service；中间件必须在目标路由之前注册并限制匹配范围，受保护扩展不得给公开 CRUD 增加登录要求。保留 create-once 文件已有导出与业务逻辑，不手改生成文件。需要行为测试时使用完整 `createApp`，用依赖替身断言目标 handler 实际执行、请求未被当成记录 id，并覆盖相应的身份与权限分支；只测子路由不能验证完整挂载顺序。

## 6. 接入前端

已有前端业务按需替换本地或模拟数据的访问层，保持既有界面、交互和业务行为；已有云端接入只调整需求涉及的调用，不因本轮启用或生成重写应用。

业务模块只从 `src/services/cloud` 导入生成或应用级 service，不得导入 AppBase SDK。host bootstrap 提供唯一的 `QmuseCloudClient`，生成的 `requestCloud()` 通过唯一 Function 传输 method/path/query/body。

区分读取失败、成功但无数据与主资源未找到。仅主资源自身返回明确的 `404` / `NOT_FOUND` 时展示未找到，也不能据此断言已经删除；不要把 `query.isError`、超时或 `TRANSPORT_FAILED` 与 `!data` 合并为不存在。详情并行读取主记录和预算、任务等关联数据时，保留失败请求所属资源；关联读取失败不证明主记录不存在，可在对应区域重试并保留已读取内容。

编辑表单保留“未修改”和“清空”的区别。`undefined` 在 JSON 中会被省略，更新接口通常因此保留旧值；用户清空可选文本时，按当前 Service 的类型与校验契约显式发送 `""`，或在接口允许时发送 `null`。例如创建时可用 `phone.trim() || undefined` 省略空值，允许空字符串的编辑接口则发送 `phone.trim()`；不要为清空字段修改数据库约束或默认值，也不要把未编辑的字段全部置空。

写入收到成功响应后，关闭或重置本次提交的表单并刷新相关列表/计数；失败时保留输入和错误。若用户已取消并打开另一表单，成功和失败回调都应绑定原提交实例，不能关闭新表单或把旧错误带入新表单。需验证这些交互时，检查真实请求中的清空字段、重新读取后的值和弹窗状态，不能仅凭保存接口成功判定界面已完成。

游标锚点可能被另一会话删除或移出当前筛选。收到明确的 `CURSOR_INVALID` 时清理失效分页位置，重新读取当前账号、当前筛选的第一页，并说明列表位置已变化；不要把它统一显示为网络故障或反复重试同一游标。保留服务端的 owner/筛选校验，不降级为无范围查询；写入已成功而后续列表刷新失败时，仅恢复读取，不重投写入。核对第一页缓存不会继续显示已删除的锚点。

受控编辑弹窗不能只在 `onOpenChange(true)` 中回填字段：父组件直接修改 `open` 时不一定触发该回调。按弹窗和记录的生命周期初始化表单，例如仅在打开时挂载、按记录 ID 区分实例；取消后重新新增应为空，切换记录应显示对应值。保存期间防止重复提交，并锁定关闭，或以提交实例校验回调，避免旧响应影响新表单；用真实页面验证回填、取消重开、失败后保留输入和等待响应时的操作。确认组件的 action 可能默认关闭弹窗，需要等待写入结果时显式控制关闭时机，失败在对应确认框显示错误。

使用已有认证 facade 时遵循 SKILL.md 的 Session 门禁和注册/登录契约；公开类型从前端入口读取。只有需要修改 client/认证 transport、多端适配或文件能力时，再读 [cloud-runtime.md](cloud-runtime.md)。

## 7. 本地静态门禁与可选深度检查

在 Musepub 沙箱，完成生成后独立执行 `qmuse-cli hono validate --json` 和 `inspect --json`，验证 Schema、生成物、前端边界与目标路由策略。Function 本地依赖已准备好的开发机或 CI 可独立执行：

```bash
qmuse-cli hono check --json
```

`check` 先执行静态 Schema/config、边界检查，再运行 Function 的 `npm run check` 和 `npm run smoke:appwrite`；它不会安装依赖或运行业务测试，不能作为沙箱部署的必经门禁。平台主动 `validate_project` 只执行静态分析和已声明的 Function `ut run check`，最终交付门禁执行生产 build 和已声明的 `ut run test`；开发机排错也可在依赖已就绪的 Function 目录单独运行，它先通过 `build:test` 编译到 `dist-test`；`test:unit` 仅运行当前源码树对应的测试产物。生产 build/typecheck 不包含独立测试文件或测试替身，业务源码的类型与契约仍严格校验。

在 Musepub 中，如果返回 `FUNCTION_DEPENDENCIES_NOT_READY`：

1. 在检查记录中如实保留 `check` 中 Function typecheck/smoke 未执行的事实，不能写为本地 Function 检查通过；
2. 不得在沙箱运行 installer、读取 `utoo`/Runtime 源码或添加 ambient declaration shim 掩盖问题；
3. 继续 `validate_project`，由平台并行调度根项目 check 与云服务分支，云服务内部先执行 Schema 预检和静态分析，再准备 Function 原目录依赖并执行已声明的 check，主动阶段不跑单测或生产 build；最终交付才在项目外临时目录对实际源码包安装、生产 build 并测试，不占用新 Workspace 名额，不复制源码用于日常校验，也不安装前端依赖；
4. 平台编译或测试失败必须修复后重查，安装/超时/环境异常按检查受阻处理。旧应用未配置 `scripts.test` 时保留构建检查并注明未执行单测，不算测试通过。Chat 自动部署复用相同源码的已验证产物；没有匹配产物时对固定保存版本完整构建并执行已声明单测，通过后部署。最终云函数校验仍失败/受阻时停止自动部署，保留代码和原活动版本；独立手动保存、导入或密钥重部署继续沿用原构建契约。不得删除断言或改成空操作来宣称通过。构建通过不代表 AppBase Deployment 已 ready，云端结果单独验收。

前端 build/typecheck 和应用相关测试不依赖 Function 本地 `node_modules` 时应照常运行。通用 smoke 通过不能证明支付、并发、认证或状态机正确。

## 8. 平台同步与密钥配置

权益确认与 dev binding 已在流程开始时完成，本节不再次启用或初始化。`hono init` 的本地生成成功和 enable 的 binding 成功均不表示 Schema 或 Function 已部署。

在 Musepub 中，正常版本保存后由平台异步同步开发环境 Schema 和 Function；平台使用已确认的 dev binding 和托管部署身份，开发同步进度与结果由平台界面承接。执行边界见 [cloud-runtime.md](cloud-runtime.md#部署门禁)，交付说明见 [acceptance.md](acceptance.md#最终报告格式)。生产发布仍需平台发布确认。

按实际业务需要配置密钥；不得为管理员后台另建认证签名和 token 体系。需要密钥时执行（示例名称按实际集成替换）：

```bash
qmuse-cli cloud set-secret "EXTERNAL_SERVICE_API_KEY"
```

```bash
qmuse-cli cloud list-secrets
```

平台 UI 负责安全收集值；命令中只能出现密钥名称，不能出现密钥值。

## 9. 部署兼容门禁

当前 Musepub 版本保存后的开发同步原生接受以下 Hono 产物：

- 包含 `qmuse-cloud-api` 声明的 `.qmuse-hono/schema.json`；
- `functions/qmuse-cloud-api` TypeScript 源码构建；
- 通过 Cloud Client 调用 Hono API 的 `src/services/cloud/*`；
- 所需 secret 元数据和 Function scopes。

目标宿主明确拒绝当前 Hono 产物时，报告本地实现状态、cloud binding 状态、缺失或被拒绝的协议，以及需要补齐的适配。尚未取得后台部署结果时，继续按对应版本查询；不能据此推断适配缺口，也不伪造兼容文件。

## 10. 基于证据交付

日常交付简要介绍功能与使用方式，实际阻塞或用户操作单独说明。用户要求部署/E2E 验收时再按 [验收与报告](acceptance.md) 核对真实证据。
