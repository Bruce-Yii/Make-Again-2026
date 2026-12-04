# Cloud Client 与 Runtime

修改 client/transport、多端适配、文件能力、恢复或外部直部署时读取本指南。普通页面调用生成的 service 和平台自动同步遵循 SKILL.md，无需额外读取 transport 内部设计。

## 前端边界

新应用业务代码只能从 `src/services/cloud` 导入：

```ts
import { ordersService } from '@/services/cloud';
```

生成的 service 调用本地 `requestCloud()` facade；facade 委托给 host 配置的 `@qmuse/cloud-client` `QmuseCloudClient`。

公开请求契约保持 HTTP-shaped：

```text
method + /api path + query + JSON body + allowed business headers
```

host adapter 内部可以使用 AppBase Functions `createExecution`。query 编码在 `path` 中；执行结果使用 `responseStatusCode`、`responseBody` 和 `responseHeaders`。不得把 Functions instance 或 AppBase client 暴露给应用业务模块。

上述是普通 JSON 业务契约。涉及原始 urlencoded 表单、第三方回调或需要调用方直接收到 HTTP 响应时，先读 [表单与响应](http-forms-and-responses.md)，核对当前 transport 的原始 body 支持和执行 API 的响应模式，不能用 JSON 包装或仅检查 Execution 内部结果代替验证。

新业务/前端代码禁止：

- `TablesDB`、`listRows`、`createRow`、`updateRow`、`deleteRow`；
- `@qmuse/appwrite`、`@qmuse/appwrite-runtime-sdk`、`appwrite` 或原始 AppBase database SDK import；
- 旧 `listQmuseRows`/`createQmuseRow`/`updateQmuseRow`/`deleteQmuseRow`；
- 硬编码 endpoint、project ID、database ID、bucket ID、permission；
- `getClients()` 或其他原始 client 逃生口。

应用可以直接依赖 `@qmuse/cloud-client`；SDK 的 `/web` 入口封装 Appwrite Web SDK，并通过正式依赖自动安装它，`/miniapp` 入口使用应用提供的 Taro runtime。原始 Account/Functions/Storage adapter 仍封装在 SDK 内，不暴露给业务模块。

构建时必须将 `process.env.TARO_ENV` 替换为 `h5`、`weapp` 或 `alipay`。宿主初始化代码直接在条件表达式中检查该变量，将 `/web` 和 `/miniapp` 动态导入放在独立的 `if/else` 分支，便于构建器裁剪另一端入口；不要用运行时函数选择 SDK 导入。已有 `src/services/cloud/client.ts` 属于 create-once 文件，`init` 不会自动更新它，升级时需按当前模板迁移并验证三端打包。旧 Cloud Client 版本尚无正式 Appwrite 依赖时，应用需显式声明 `appwrite@24.1.1`，直到安装包含修复的 SDK 版本。

## 认证 transport

Cloud Client 复用 AppBase Account Session，Function execution adapter 依赖该 Session 注入可信 Runtime user/JWT header。管理员页面也使用同一认证 transport，不额外实现 token store、Session 桥接或自定义身份头；管理员授权见 [认证与安全](auth-and-security.md#管理员后台)。

当前 `register()` 只创建账号并返回用户信息，不返回 Custom Token，也不创建或替换 Session；`login()` 和 provider login 才通过一次性 AppBase Custom Token 建立原生 AppBase Session。前端状态更新和注册后自动登录示例见 [前端认证接入](frontend-auth.md)。当前 Cloud Client 的 refresh/restore 操作复用 AppBase Account Session，不是独立业务 refresh token。不得新增独立业务 session 改变当前注册契约；Custom Token 只在内部交换，不持久化其 secret。

不得默认把 refresh token 放进浏览器 `localStorage`。不得把平台登录当作生成应用的登录。

账号变化后的状态处理与未知写入见 [前端认证行为](auth-and-security.md#行为测试)。不额外实现通用 401/429/5xx 重试；保留 SDK 对具体认证错误的处理，服务异常不等同于确认退出。

## 文件

业务代码通过 `src/services/cloud` 导出的 `fileService` 使用逻辑文件 resource；facade 内部调用 `cloudClient.files`，不直接选择 bucket 或 permission。

### 文件上传与访问

图片是文件的一种，图片和其他文件统一通过 `fileService.upload()` 上传，按访问需求选择公开或私密资源，与文件类型无关。普通公开文件使用 `public-file`。

- 用户接受“持有链接即可查看、无需验证查看者身份”时，使用 `public-file` 和公开 URL；不只因文件属于订单、截图或附件就改成私密存储，也不额外增加账号体系。
- 随机文件 ID 能降低链接被猜中的可能性，但公开 URL 不验证查看者身份，链接被复制或转发后仍可访问。“不展示链接”不等于仅指定用户可读；页面展示文件仍需将访问地址交给客户端。不能承诺随机 ID 或隐藏按钮提供身份隔离。
- 用户明确要求“仅客户本人和商家可看”等身份限制时，复用私密文件与服务端授权。只有访问要求不明确或与公开链接方案冲突时，才简短确认是否接受持链接可读；已明确接受时直接沿用，不反复确认。保留已有应用明确的访问要求，不因上传或读取失败切换公开/私密。

上传成功后，再通过现有文件接口获取访问地址；以下以公开 PNG 图片的页面展示为例：

```ts
import { fileService } from '@/services/cloud';

const uploadedFile = await fileService.upload({
  resource: 'public-file',
  file: blob,
  name: 'image.png', // 与实际图片格式一致
});

const access = await fileService.createDownload({
  fileId: uploadedFile.id,
  disposition: 'inline',
});

// 业务记录保存 uploadedFile.id。
// 已确定为公开文件时，可同时保存 access.url；本例用于页面展示图片。
```

- `upload()` 返回文件记录，使用 `uploadedFile.id`，不假设存在 `uploadedFile.url`。
- `public-file` 无需应用 Session；其访问接口返回公开 URL，无需签发 File Token，不要另外生成临时链接或修改有效期。公开 URL 可跨页面复用，不必每次渲染都重新请求。文件删除或存储配置变化仍可能使地址失效。
- 下载文件使用 `createDownload({ fileId })`；展示原图使用 `createDownload({ fileId, disposition: 'inline' })`，需要图片缩略图或尺寸处理时使用 `createPreview()`。这些是上传后的不同访问方式，不另建图片上传链路。
- 上传成功但获取地址失败时，保留已返回的 fileId，提示“文件已上传，获取访问地址失败”，允许只重试获取地址，避免重新上传。
- 私密文件先明确访问对象与身份方案，保存 fileId，查看或下载时经授权获取有效访问地址；临时 URL 不作为持久访问依据。不通过延长至一年或改为公开绕过访问要求。
- Web 的 Blob 显式提供正确文件名；小程序沿用本地文件路径上传，不套用 Web File/Blob 示例。命名与旧 SDK 兼容方式见下文。

验证此流程时，覆盖无登录上传、另一个浏览器打开、超过五分钟后仍可读取公开地址，以及取地址失败后仅重试该阶段。文档修改不等于已完成这些真实环境验证，也不会自动修复存量应用。

### 上传和异步执行恢复

安装的 SDK 支持时，按其公开类型使用 `prepareUpload`、`completeUpload`、`cancelUpload` 和恢复回调；只保存允许的非敏感恢复元数据，保持原 project、owner 和 file 绑定，完成凭据不落盘、不记录。完成/取消与分片返回异常时，先核对原意图或回执，不直接创建第二个上传；恢复接口不等于重新发送字节。身份变化后停止旧任务并清理临时访问 URL。

`cloudClient.jobs` 在适配器支持时提供 execution 回执及查询恢复；保存原回执不等于实现持久业务队列、跨实例租约或 exactly-once。页面重载、超时和回执丢失不证明业务未执行，不能据此重复提交。先确认实际安装版本、原 execution 和业务结果，再决定下一步。

### Web 文件上传命名

文件选择器返回的 `File` 自带文件名，可直接传入。Canvas 导出、图片压缩或格式转换产生的 `Blob` 没有原文件名，应显式提供与实际内容格式一致、且符合目标 resource 扩展名限制的 `name`：

```ts
import { fileService } from '@/services/cloud';

const image = await fileService.upload({
  resource: 'public-file',
  file: blob, // 实际内容为 PNG 的 Blob
  name: 'image.png',
});
// 业务记录保存 image.id，预览/下载复用 fileService。
```

包含命名透传修复的 Web SDK 会将解析后的同一文件名用于上传意图和每个 multipart 分片。显式 `name` 优先于 `File.name`；没有提供名称的普通 Blob 仍回退为 `upload`，不会根据 MIME 自动补扩展名。仅修改文件名或 `mimeType` 不会转换图片内容。此规则针对 Web Blob/File；小程序仍按本地文件路径上传，不使用 Web `File` 包装。

旧 Web SDK 可能只将 `name` 传给意图接口，实际 multipart 文件名仍为 `upload`，从而触发存储的 `File extension not allowed`。应用尚未更新到包含修复的 SDK 时，可将 Blob 包装成命名 File：

```ts
await fileService.upload({
  resource: 'public-file',
  file: new File([blob], 'image.png', { type: 'image/png' }),
});
```

更新本技能或重新运行 `hono init/generate` 不等于更新应用实际加载的 SDK。先核对依赖解析与实际加载的构建产物；修复发布并被应用采用后才使用 Blob + name 作为已修复路径，不能仅凭版本号或本地源码推断线上已生效。验收时检查初始化请求的 `name` 与实际 multipart 的 `filename` 一致，分片也保留同一文件名，再确认上传与 complete 均成功；初始化名称正确不足以证明修复生效。

返回给浏览器或小程序的上传、预览与下载 URL 必须使用平台注入的
`QMUSE_APPWRITE_PUBLIC_ENDPOINT`。`APPWRITE_FUNCTION_API_ENDPOINT` 仅用于云函数内部 SDK
调用，可能是内部 HTTP 地址，不能用于客户端 URL，也不能作为公开端点缺失时的回退。

职责划分：

- Hono Function：upload intent、authorization、逻辑 resource 到 bucket 的 policy、completion/cancel/delete/access 和 File Token 决策；
- Cloud Client 内部 transport：Web/小程序 byte、chunk、progress、Session fallback 和临时文件清理；
- AppBase Storage：文件内容存储，公开桶允许匿名创建/读取，不授予匿名修改或删除权限；私密桶保持受保护。

直传 byte 是性能优化，不是密钥边界。private bucket/file permission 必须阻止未授权 direct read/update/delete。真实 `fileSecurity` 与 File Token 行为必须通过 AppBase E2E 验证，不能从 mock 推断。

## QMuse 控制命令

如需确认已安装的平台 cloud 命令表面，可以运行：

```bash
qmuse-cli cloud --help
```

这里的 `--help` 仅用于平台级 `qmuse-cli cloud` 控制命令；不得用 `qmuse-cli hono --help` 或内部 Runtime `--help` 探查 Hono Runtime。

Hono 应用首先在读取项目或写业务 Schema 前，独立检查权益并启用 dev binding：

```bash
qmuse-cli cloud enable --json
```

本命令不需要 Schema、不执行沙箱或 Runtime、不生成代码。已有有效 binding 时复用；未开通则暂停确认，继续后在空间锁内重新检查状态与权益并创建 binding。已释放时返回 `CLOUD_SERVICE_RELEASED`，不会恢复或重建，也不会触及生产环境。返回 `ok:true, status:enabled, enabled:true` 后，先按 [工作流](workflow.md#1-了解现有业务与接入状态)核对前端业务和 Hono 接入状态。首次接入才先写真实业务 Schema，再独立执行本地脚手架初始化：

```bash
qmuse-cli hono init --json
```

平台先运行本地 dry-run 并复用已启用的 dev binding，再执行真实初始化。显式 `--dry-run` 不检查权益，也不创建云资源。

已有 Hono 接入复用现有 Schema、API 配置和业务代码，按需演进与生成，不因 enable 成功就重新初始化；接入中断或产物异常按实际阶段和 diagnostics 处理。

### 独立恢复入口

启用/初始化返回 `CLOUD_SERVICE_RELEASED` 时，停止当前云服务生成流程并说明状态。只有用户明确要求恢复云服务时，才独立执行：

```bash
qmuse-cli cloud recover
```

平台通过独立的 `qmuse-cli-cloud-recover` 协议展示恢复状态与权益，等待用户确认；不是 enable 的 recovery 参数或自动重试。此操作恢复该应用已释放的开发/生产环境，各环境按自己的释放时间决定恢复原环境还是超期重建（原数据无法恢复）；必须展示这些影响，不把 dev 的恢复窗口推断成所有环境的窗口。用户取消后不得同轮重试或用 init/enable 绕过。

工具返回匹配 `command:qmuse-cli cloud recover` 的 `ok:true, status:recovered, recovered:true` JSON 才能报告恢复成功；`status:skipped, recovered:false` 是取消，`ok:false` 是阻塞或失败。点击继续、空输出或权益阻塞不是成功证据。恢复不生成本地脚手架，也不证明当前 Schema/Function 已部署。恢复成功后重新执行 `cloud enable --json` 确认有效 dev binding，再继续业务流程。平台现有恢复按钮/API 仍为独立入口。

密钥控制命令仍使用：

```bash
qmuse-cli cloud set-secret "KEY_1, KEY_2"
```

```bash
qmuse-cli cloud list-secrets
```

`set-secret` 通过安全交互收集值。`list-secrets` 只返回 metadata/status。

不得把旧 `cloud data create/delete/query` 用作生成应用的业务数据路径；Runtime 业务操作必须经过 Hono API。

`qmuse-cli cloud schema preflight --candidate ...` 是平台候选预检入口，Schema 位于 `.qmuse-hono/schema.json`。已有 READY 基线新增表或收到候选授权诊断时，按 [候选流程](workflow.md#已有云服务的-schema-演进与候选预检)执行；首次无 READY 基线不需要新增表授权。本地 `hono validate/inspect` 不替代候选授权，预检通过也不是已部署证据。内部表由 `hono init` 补齐，不手工推导。

## 部署门禁

部署不属于 `qmuse-hono-cli`。先区分平台生命周期与模型直接部署。

### QMuse 平台开发同步

在 Musepub 中，用户确认启用云服务或已有有效 dev binding 后，平台负责托管部署身份。正常代码版本保存会异步触发该版本的 Schema 和 Function 开发环境同步；Function 上传前仍须校验实际源码包，云端 Deployment 成功后才可确认部署。同步后平台刷新预览运行时配置。无需让用户重复选择开发环境、OAuth/API Key 或提供部署凭据，也不需要模型另外执行直部署脚本。

这条链路原生支持 `.qmuse-hono/schema.json`、`functions/qmuse-cloud-api` 源码和 `src/services/cloud/*`。没有有效 binding、用户取消初始化、云服务已释放，或 Schema/build/Deployment 真实失败时，按平台诊断处理；不要把这些真实阻塞与“异步结果尚未取得”混淆。

后台进度与结果由平台现有部署状态查询和预览刷新链路承接，交付说明见 [验收与报告](acceptance.md#最终报告格式)。不要在全局质量门中等待部署、伪造聊天消息或编造未提供的状态查询命令。查询证据须匹配当前应用、代码版本和环境；表 READY 不能替代 Function Deployment ready，二者也不能替代真实业务 E2E。

### 生产发布与外部直接部署

QMuse 生产发布由平台发布流程确认，开发同步不构成生产发布授权，也不要求用户把平台凭据交给模型。

只有模型被明确要求直接部署外部环境/实例时，才需要另行满足：

1. 由用户明确目标 environment/instance；
2. 由用户选择当前支持的部署认证方式，不得根据本地 credential 猜测；
3. 复核本 Skill 中的 Schema、Function、scopes、权限、Storage 和部署边界，并检查 CLI diagnostics；
4. 确认 QMuse backend-sync 原生支持 `qmuse-cloud-api`、TypeScript 源码构建、当前 Schema、secret 和仅 Cloud Client 的前端；
5. 目标宿主明确拒绝当前 Hono 产物时，报告实际诊断和适配缺口，不仅凭内部包名判断兼容性。

没有明确授权时，不得用自定义直部署脚本替代平台链路。平台已确认的开发同步不授权模型直接创建其他 table、Function、bucket、API key 或生产资源，也不授权更换目标实例。

## 真实 Runtime E2E

对于需要认证和业务授权的资源，至少验证：

1. 应用 register/login 不依赖 QMuse 平台登录；
2. Cloud Client 成功建立 AppBase Session；
3. protected Hono 调用通过可信 Runtime identity/JWT 验证，principal 来自该账户；
4. Service 实现业务权限和字段赋值，服务端按声明填充审计字段；
5. 按实际业务权限验证读写允许/拒绝，不按创建者身份自动判定；
6. Session 恢复、刷新和退出遵循 Cloud Client 契约，退出后受保护请求被拒绝；
7. Function log/error 不泄露 credential；
8. 记录 deployed source/version 和 target environment。

存在文件、admin、schedule/event、事务或幂等能力时，增加对应 E2E。

## 无登录公开上传

文件的公开/私密选择、上传与访问方式见 [文件上传与访问](#文件上传与访问)。`user-avatar` 仍要求身份。复用 fileService，不新增登录页、游客账号或匿名 Session。

SDK 内部传递一次上传的 `completionToken`（32 字节随机，服务端仅存摘要，绑定文件及一小时期限）。匿名意图缺少凭据视为协议错误，不能转登录；重复确认仍验证凭据。仅有幂等键不能重取匿名意图，重取须证明持有原令牌。令牌不放 URL、日志或业务持久记录。匿名失败不调用取消，由现有过期清理处理；READY 不清理。匿名删除/取消拒绝。

公开桶允许 create(any)、read(any)，不授予 update/delete，关闭 fileSecurity，保留大小/扩展名限制。客户端仍直传：可以绕过意图写入，上传后可在 complete 前公开读取；无业务记录的直传文件不属于意图清理范围。函数控制业务登记，不是文件内容唯一入口。需真实验证目标小程序跨分片上传。
