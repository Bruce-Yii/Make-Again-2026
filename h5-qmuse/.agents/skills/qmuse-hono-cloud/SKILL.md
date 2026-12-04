---
name: qmuse-hono-cloud
description: 使用 Backend-first Hono 架构构建、演进或排查 QMuse 云服务应用，支持平台沙箱与 qmuse create 生成的本地项目。适用于 Schema/API、业务 Service、认证、文件、回调和执行诊断。
---

# QMuse Hono Cloud

每个应用由一个 Hono Function 承载数据库访问、鉴权、校验和业务规则。本地逻辑名为 `qmuse-cloud-api`；关联共享云服务时，平台分配独立物理函数，前端从运行时配置读取其 ID。多个应用共享表结构和数据，不修改其他应用的函数。前端业务通过 `src/services/cloud/*` 调用，不直接访问 TablesDB 或暴露原始 AppBase client。

## 执行环境

- **本地 CLI 项目**：`.qmuse/project.json` 声明 `schemaVersion: 2`、`cloudArchitecture: HONO_BACKEND_V1` 时，先读 [本地 CLI 流程](references/local-cli.md)，通过 `qmuse hono` 生成、`qmuse import` 同步。首次没有 appId；使用本地流程的权益、检查、密钥与部署入口。
- **平台沙箱创作**：使用下文“平台沙箱接入与修改”及平台执行约束，通过既有应用上下文、`cloud enable`、`validate_project` 和保存版本完成同步。

Schema、API、权限、认证及业务扩展契约共用下文和相关参考。涉及时间字段时按 [时间字段与整数范围](references/schema-and-generation.md#时间字段与整数范围)统一单位、显式声明新数值时间戳的整数宽度，不改写既有字段约束。内部计算值写入也按列契约校验整数，拒绝码为 `INTEGER_VALUE_INVALID`。

## 按需求确定操作范围

先根据用户需求与已有上下文判断是否需要云服务及身份能力，再进入相应环境的启用流程。无关界面工作不接入云服务；用户明确要求纯本地状态时，不额外接入云服务。

接入已有云服务时，先根据用户本轮需求和已有业务确定需要读取或写入哪些数据。“展示、查询”只启用所需的 list/get；新增、修改、删除仅在需求包含相应行为时启用，并同步限制 API 配置和页面交互。共享数据库不代表当前应用需要完整 CRUD，也不决定访问模式；public、authenticated、admin 等接口访问策略仍按业务要求选择。保留历史应用已有接口，只有需求涉及其调整时才修改，不因重新接入批量改变权限。

## 默认认证与数据边界

- 需要云服务的普通 todo、公开浏览、匿名工具或提交等业务，未表达身份连续性或访问控制需求时默认公开访问，不生成登录/注册页、账号导航或全局登录门禁。不能因采用 Hono、数据库、文件能力或执行 `hono init` 就启用认证；不创建游客账号、匿名 Session 或虚构身份，不新增 `auth:false` 开关。
- 只有用户明确要求登录、注册或账号功能，或在必要澄清中确认采用应用账号作为身份方案后，才接入 `authService` 和认证流程。要求“每人自己的数据”“内容不能公开”、资源归属隔离、角色权限或管理后台，但身份方案不明时，先澄清必要的访问对象与身份识别方式，不自动加登录，也不降级公开。已有明确方案或可复用认证时直接遵循，不重复询问。
- 多人协作或跨设备访问本身不代表必须登录；公开共享无需账号，个人隔离需要稳定的身份识别和授权依据。私密需求的身份方案尚不能确定时，可确认是否先做界面演示；演示阶段不上传真实私密内容、不开放真实私密资源，不把私密数据降级公开。
- `hono init` 生成的认证路由和 `authService` 是通用脚手架。无需认证时保留生成文件，但不在业务页面、路由、导航或状态管理中接入认证。明确需要认证时，核心内容可匿名使用的应用只在访问私有资源或执行受保护动作处触发登录；整个应用天然私有时才将登录页作为首屏。
- 登录方式按目标端限定：PC 支持用户名密码登录；Hono 非小程序应用还可按手机号登录技能接入手机号验证码登录；微信小程序支持用户名密码登录和微信登录；支付宝小程序支持用户名密码登录和支付宝登录。先根据已有项目与用户需求确认目标端，反问和实现都只使用该端支持的登录方式；PC 不列出微信、支付宝登录选项，不因在微信或支付宝内打开网页就视为对应小程序。非小程序用户未指定登录方式时，可提供账密与手机号选项；用户已选择时直接执行。明确要求未支持的方式时，说明当前能力范围并确认可支持的替代方案，不承诺直接接入。
- 普通图片默认 `public-file`，允许无登录上传和读取；匿名删除、取消上传被拒绝。头像仍属于账号功能；私密文件必须先确定身份与授权方案。
- Web 上传生成的 `Blob`（如 Canvas 导出或图片转换结果）时，通过 `fileService.upload` 显式提供带真实扩展名的 `name`；旧 SDK 的兼容方式及实际 multipart 文件名检查见 [文件上传命名](references/cloud-runtime.md#web-文件上传命名)。文件选择器返回的 `File` 可沿用原名，小程序继续使用本地文件路径。
- 公开业务错误按业务/服务异常展示，不自动跳转登录；401 不能作为创建游客身份、启用登录或把私有接口改成公开的理由；受保护操作按已明确的身份方案处理。
- 默认身份来自该应用 AppBase Project 的用户与 Session，不复用 QMuse 平台登录，也不是独立业务 users/refresh-token 系统。认证方式遵循上述目标端限制；若修改后端认证、角色或要求独立业务身份，必须读 [认证与安全](references/auth-and-security.md)，核对真实导出和调用者。
- 管理员/超管后台必须复用应用 AppBase（Appwrite）的用户、Session 与服务端 `admin` label，前端使用现有 `authService`，管理接口接入 `registerAdminRoutes`。不得另建管理员密码/会话表、自签 token 或自定义身份头。“只有一个管理员”“账号固定为 admin”“单独的后台登录页”不改变认证体系；账号配置、业务权限和存量自建认证的处理见 [认证与安全](references/auth-and-security.md#管理员后台)。
- 按已确认需求接入登录/注册页面时使用现有 `authService`，输入、用户字段和会话流程读取 [前端认证接入](references/frontend-auth.md)，具体签名以当前项目 facade 和已安装 SDK 的公开类型为准。用户名密码模板的密码范围是 8–32 位，不额外推导复杂度要求。
- 业务权限写在可编辑的 `service.ts`，依据可信身份和实际角色、审批资格、支付及状态规则判断，先授权再产生副作用。不按 owner/创建者等字段名推断权限，不生成通用“允许访问”的占位判断。表权限及新行权限保持 `[]`、row security 关闭；审计字段若声明须为可选 `string(36)`，由服务端填充。
- `execute:["any"]` 只允许进入 Function，不放开接口授权。`access` 仅支持 public、authenticated、admin 或 false，分别为匿名、登录、管理员和关闭接口；具体业务操作权限由 Service 判断。旧 owner 配置须按迁移说明显式处理，不自动转换为登录权限。
- 私有业务页面缓存的查询键和失效键按可信 `user.id` 隔离，包含下拉选项；身份失效时主动移除旧私有界面，切换时重置表单和分页，并核对新账号请求返回前的界面。详见 [身份切换行为](references/auth-and-security.md#行为测试)。
- 业务授权通过后可使用 `ctx.db` 读写，公开 CRUD 的 false 不限制内部操作；通用 CRUD/repository/db 不执行记录权限检查或自动归属过滤/赋值。字段及审计约束仍有效；实现和迁移见 [业务授权与内部写回](references/auth-and-security.md#内部写回与公开-crud-权限)。

## 平台沙箱接入与修改

以下是云服务接入的主路径；操作范围和认证接入遵循上述需求判断与边界。涉及 Schema 时读取 [Schema 与生成](references/schema-and-generation.md)；其他 references 按下文场景选择，不因首次创建就顺序阅读全部文档。

1. **先权益。** 读取仓库指令并确认需要云服务后，第一条项目工具调用独立执行 `qmuse-cli cloud enable --json`。返回 `ok:true, status:enabled, enabled:true` 前不读取项目或进一步加载 references，不写 Schema/代码，不调用 init。它只创建或复用 dev binding，不生成代码、不部署。用户取消后不得同轮重试或改用 init 绕过；权益阻塞时仅继续不依赖云服务的界面工作。收到 `CLOUD_SERVICE_RELEASED` 停止，只有用户明确要求恢复才读取 [恢复流程](references/cloud-runtime.md#独立恢复入口)。仅查询已有日志不执行 enable，直接读 [运行诊断](references/runtime-diagnostics.md)。
2. **了解业务和接入状态。** 用文件读取工具核对 `package.json`、已知页面入口及相关业务，以及 `.qmuse-hono/schema.json`、`api.json`、`manifest.json` 和相关云服务产物。只有模板时按需求建模；已有前端时保留界面与业务，替换所需的数据访问；已有 Hono 时复用现有配置和 Service。部分产物不完整要核对实际阶段，不能凭单个缺文件就重建。首次尚无 Schema 时不先运行 ls 等普通 Bash，也不写占位 Schema 绕过门禁。独立文件可同批读取；已有明确证据时不反复列目录或重读未变内容。
3. **建模与初始化。** Schema 是数据事实，API 配置是接口策略，manifest 由 CLI 管理。首次先写真实业务 Schema，再独立执行 `qmuse-cli hono init --json`，由 CLI 合并 Function 和内部表；平台已内置 init dry-run 预检，不必例行再单独执行一次。已有接入不例行重跑 init。已有 READY 基线新增表或收到 `APPWRITE_SCHEMA_PREFLIGHT_REQUIRED` 时，必须先按 [候选预检](references/workflow.md#已有云服务的-schema-演进与候选预检)授权，再改真实 Schema。
4. **校验与生成。** 独立执行 `qmuse-cli hono validate --json`、`qmuse-cli hono inspect --json`，核对表、路径、operation、权限和 internal 策略。只为启用、非 internal 且操作策略为 public/authenticated/admin 的表执行 `qmuse-cli hono generate --table <id> --json`；`--all` 需逐表审查，生成影响不明确时才先 dry-run。`user_auth`、`qmuse_files` 必须存在且为 internal；缺失或旧模板不兼容按 [工作流](references/workflow.md#2-先建模)处理，不手工猜内部表。
5. **接入业务。** 首次按 `result.entrypoints.readme` 读取项目简介和入口索引，再按本次任务选择 `resources` 中的业务 `businessService`、前端 `frontendService`；明确需要登录时读取 [前端认证接入](references/frontend-auth.md)，不从项目 README 获取认证示例；需要签名时看 `inputTypes` / `serviceContract`，新增接口时看 `businessRoutes`。公开自定义业务接口先读 [路由与中间件扩展](references/workflow.md#路由与中间件扩展)，不能从公开 CRUD 推断自定义路由也公开。资源下的受保护自定义接口从对应 `businessRoutes` 注册，先于该领域 CRUD；全局 `registerAuthenticatedRoutes` 在生成 CRUD 之后，不能用来抢占资源具体路径或包裹 CRUD。旧 CLI 没有这些字段时沿用前端入口和对应领域文件，不为补说明重跑 init。普通 CRUD、计价或日志扩展优先使用这些契约；修改认证、中间件或出现具体诊断时才深入对应实现。业务代码只从 `src/services/cloud` 导入；已有入口缺少类型时可从 facade 的 `Parameters` / `Awaited<ReturnType>` 派生，不添加类型 shim。已有 CRUD 的规则、日志、清理写入领域 `service.ts`，在基础 CRUD 前完成业务授权，保留字段和审计约束，不重复注册 CRUD 路由。后续修改先读已有方法及相关测试，保留前轮规则；未变的接入说明无需重复读取，重新生成只更新机械层，不覆盖 create-once 文件。
6. **检查。** 完成修改后以当前源码执行 `hono validate`、`inspect` 和 `validate_project`。配置未变不反复做同一阶段的校验，但生成后仍需检查生成物和前端边界。新增或修改自定义请求、查询和错误映射时，按下文“业务调用契约”核对路径、查询构造和异常分类，不以编译通过代替。平台并行调度根项目 check 与云服务分支；云服务分支依次执行 Schema 预检、表引用/查询参数静态分析、原目录增量依赖准备和已声明的 Function `ut run check`；主动阶段不执行单测或生产 build。无 check 时明确仅完成静态分析，不回退 test。最终交付门禁对实际源码包在独立临时目录安装、build、检查产物并测试，通过后交接；不新增 Workspace。最终云函数校验失败或受阻时仍可保存代码，但不自动部署；保存后没有匹配的已验证产物时，平台按固定版本完成 build 和已声明单测，通过后再部署，不要求模型手工补建产物。安装由平台承担，依赖已就绪时沿用包管理器的增量机制，不要求模型手工补装。编译或测试失败修复后重查；下载、超时、环境异常不能算通过。Agent 编写和维护离线测试，执行交给统一门禁。普通 CRUD 完成静态校验和平台编译、已有测试；用户要求测试或支付、复杂权限、事务等高风险修改再补针对性断言，保留已有测试。开发机/CI 的可选 `hono check` 与依赖未就绪处理见 [深度检查](references/workflow.md#7-本地静态门禁与可选深度检查)。
7. **交付。** 简要说明功能和使用方式，有真实阻塞或需用户操作时再说明。用户已确认启用后，保存版本由平台异步同步开发环境，进度由平台展示，不另行要求部署凭据或模型直部署。init、build、保存成功都不能当作部署或业务 E2E 成功。正常尚未生成的产物不是异常，直接说明下一步业务动作；应已存在却缺失时才排查。简单任务的进度说明随实际工作更新，不为维护进度列表单独增加往返；复杂任务仍按需要跟踪计划。

编辑表单须区分未修改与清空：`undefined` 会从 JSON 中省略，不能用 `trim() || undefined` 表达清空可选文本；按 Service 契约传递显式空值。写入成功后的表单收起与列表刷新见 [前端接入](references/workflow.md#6-接入前端)。

## 业务调用契约

- 前端优先复用生成的 `frontendService`。自定义接口通过 `src/services/cloud` 的 `requestCloud` 调用，path 必须是 `/api` 或以 `/api/` 开头，例如 `/api/memos`；后端资源路由注册才使用相对 `/api` 的 `/memos`。query 使用独立参数，不拼进 path。生成 Service 已处理响应解包；自定义 `requestCloud<T>` 返回 `CloudResponse<T>`，`.data` 是 HTTP 响应体，业务响应若为 `{ data: ... }` 才继续读取内部 `.data`。
- 服务端优先复用生成的业务 Service/repository；自定义查询仍使用受限的 `ctx.db`。查询条件使用 `appbase-node-sdk` 的 `Query` 方法构造，不手拼 `equal(...)`、`orderDesc(...)` 等字符串；数据库 ID 使用生成的 `core/clients.ts` 的 `databaseId()`，不写死。扩展查询前读取 [数据库查询契约](references/workflow.md#数据库查询契约)。
- 前端按 SDK 公开错误类型和错误码分类，保留 `code`、`requestId` 等诊断字段；业务/服务异常、路径等参数校验失败和未知异常不能统一改成 `NETWORK_ERROR`。本地抛错不代表请求已到云端；未知异常使用通用失败提示，不直接展示原始异常信息。完整响应和处理规则见 [统一业务错误](references/workflow.md#统一业务错误)。

## 共享云服务接入

共享应用共用表结构和数据，各自保留独立 Function 与业务代码。平台沙箱 `cloud enable` 成功后，若返回共享绑定，或已知当前应用关联共享云服务，须在修改 Schema/API 或执行 init 前读取 [共享云服务接入](references/shared-cloud.md)；普通独立云服务无需读取。

## 按场景读取

- **修改 Schema/API 或生成 CRUD**：[schema-and-generation.md](references/schema-and-generation.md)。
- **已有 READY Schema 演进、部分初始化、复杂业务、路由/中间件扩展**：[workflow.md](references/workflow.md)。中间件须先于目标路由注册并调用 `await next()`，不能通过重复 method/path 覆盖或包裹 CRUD；保留鉴权与路由优先级。
- **前端登录、注册、恢复会话、原生 HTTP 会话桥接或头像展示**：[frontend-auth.md](references/frontend-auth.md)。仅在已确认需要账号能力时读取。
- **改动后端认证、provider、admin、跨用户策略、密钥或独立业务身份**：[auth-and-security.md](references/auth-and-security.md)。
- **文件上传与访问（含图片）**：统一复用 `fileService`，按访问需求选择公开或私密资源，与文件是否为图片无关。用户接受“持链接即可访问”时使用 `public-file`，不只因订单、截图等业务名称增加登录或私密存储；随机文件 ID 不等于身份鉴权。上传返回文件记录，再获取访问地址。完整用法及图片展示示例见 [文件上传与访问](references/cloud-runtime.md#文件上传与访问)。明确仅指定身份可读时按其授权要求处理，不因读取失败改为公开。
- **修改 client/transport、多端适配、恢复或外部直部署**：[cloud-runtime.md](references/cloud-runtime.md)。普通生成后的前端调用及平台自动同步不要求另读。
- **urlencoded 表单、支付/第三方回调、纯文本/HTML/重定向等原始 HTTP 响应**：[http-forms-and-responses.md](references/http-forms-and-responses.md)。解析字段用 `c.get('body')`，原文用 `await c.req.text()`；原生 `Response` 仍经过 Function 适配与执行 API，需要按目标入口设置函数响应透传头并验收外层 HTTP。
- **用户要求部署/E2E 验收或需核对复杂业务测试范围**：[acceptance.md](references/acceptance.md)。日常交付采用上述检查和交付规则。
- **业务异常、配置缺失与统一错误响应**：[统一业务错误](references/workflow.md#统一业务错误)。实现错误展示或转换前读取该节的 SDK 字段映射，SDK 异常的 `details` 不再包一层错误响应。预期业务拒绝使用 `BusinessError`；配置缺失使用 `requiredEnv(name)` 并保留其 `HttpError(503, ...)` 内部故障分类。首次使用前检查 `src/core/env.ts`，旧 CLI 新建项目和存量项目可能缺失，按引用中的兼容步骤补齐后再导入。前端按错误码处理，统一 HTTP 400 本身不触发退出或重试。
- **查询执行日志、排查接口异常**：[runtime-diagnostics.md](references/runtime-diagnostics.md)。普通创作不自动查询运行日志。

## 沟通约定

- 云服务相关的用户可见文字使用简体中文，名称统一为“QMuse云服务”。说明实际业务能力，不展开无关技术细节，不作未经证实的承诺；用户明确询问技术细节时按所问内容解释。
- 云服务工具的展示描述使用包含“QMuse云服务”的简短实际动作，仅使用已有展示字段，不改真实参数和源码名称；文件读写使用专用工具。
- 确需说明权限时，只说明必要的业务资源、允许操作和应用用户或角色范围。不为默认公开业务额外要求登录或授权，不引导用户修改底层数据库权限，不附加无关建议或反问；影响实现的身份或授权歧义仍按目标端能力作必要澄清。
- 完成后简述功能和使用方式，真实阻塞、必要授权或需用户操作时如实说明；检查、部署和业务验收按实际证据区分，遵循对应执行环境的交付流程。

## 平台沙箱执行约束

- 仅通过 `qmuse-cli hono ...` 使用确定性生成器，每条命令是独立 Bash 调用，不用 `cd &&`、管道或脚本串联。它不安装依赖、不部署、不访问 AppBase 管理 API。不得探查、下载或直接运行内部 Runtime，不调用旧 `cloud init`、`qmuse import` 或旧前端直连 CRUD。
- 依据 CLI diagnostics、生成类型和本技能修正源配置；不改 `*.generated.ts` 或 manifest 压制错误，不覆盖 create-once/custom 文件。仅确认 CLI 管理文件漂移并审查计划后才用 `--force`。不猜未覆盖的 SDK 行为、不加载未提供的外部平台技能。Function 固定 `appbase-node-sdk@22.3.0`，不得静默升级。
- 业务日志使用 Service 的 `ctx.logger` / `ctx.requestId`，成功事件在实际操作成功后记录；请求级扩展使用对应作用域 logger。只记录必要标识，不记录完整请求、认证头、密钥，不另建 logger 或拦截全局 console。异常继续交统一处理，不吞错、不重复打印。内部故障日志（新模板对外统一 400，旧模板可能为 5xx）可能含 SDK 原始响应/堆栈，查询时不能当作已脱敏数据，也不能返回客户端。
- 密钥仅通过 `qmuse-cli cloud set-secret "KEY_1, KEY_2"` 安全交互收集；`list-secrets` 仅查元数据。不把值放入命令、源码、Schema、日志或对话。平台开发同步不授权生产发布、恢复或外部直接部署。
- 目标宿主明确拒绝当前 Hono 产物时，报告真实诊断和适配缺口，不伪造兼容文件。只有真实匹配应用、版本与环境的证据才能声明部署/业务验证成功。
