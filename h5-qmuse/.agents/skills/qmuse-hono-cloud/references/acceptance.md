# 验收与报告

用户要求部署/E2E 验收或需核对复杂业务测试范围时，读取本指南。日常 CRUD 的必要检查和交付规则见 SKILL.md，不因准备最终回复就额外加载本文件。

## 本地架构门禁

- 只声明一个 `qmuse-cloud-api` Function。
- 前端业务代码只使用 `src/services/cloud/*` 和 `@qmuse/cloud-client`。
- 业务/前端代码中不存在直接 TablesDB CRUD、原始 AppBase client 逃生口或硬编码 AppBase resource ID。
- Schema 与 API policy 有独立事实来源。
- internal 表没有生成 CRUD。
- 按实际业务设计数据字段和权限，不要求 owner 字段或归属索引；审计字段若声明为可选 `string(36)` 并由服务端填充。表权限为 `[]`，关闭 rowSecurity。
- public/authenticated/admin/internal route 边界明确。
- 管理员后台复用 `authService`、AppBase Session/admin label 与 `registerAdminRoutes`，未新增管理员密码表、会话表或自定义 token 协议。固定账号不替代服务端 label 校验；匿名、普通用户、可信 admin 三类请求按 [管理员后台](auth-and-security.md#管理员后台) 验证。
- 源码/配置中只存在 secret name，不存在 secret value。

## 生成代码门禁

- `qmuse-cli hono validate --json` 成功，且没有未解释 diagnostics。
- 当前模板 Schema 包含外部身份映射 `user_auth` 和文件服务 `qmuse_files`；API 配置将两者标记为 `enabled:true, internal:true`。新版模板缺失时可重跑 `init` 并重新生成、校验、保存新版本；旧版 `auth/rate-limit.ts` 不会自动迁移，出现 `AUTH_TEMPLATE_INCOMPATIBLE` 必须停下明确处理。仅有 Function 源码或旧版 CLI 校验成功不代表云端表已创建。
- `qmuse-cli hono inspect --json` 与目标 table/route/access 一致。
- generated-file manifest 没有 drift/orphan。
- 已有云 Schema 从最近完整 READY 恢复，完整候选通过独立 preflight 后原样保存；候选或 READY 变化重新预检。项目质量门不能替代 Schema 候选授权。
- create-once/custom 文件未被覆盖。
- create-once 基础文件的脚手架导出仍可解析；application auth 保留 `app.ts`、context 和 middleware 使用的导出契约。
- `qmuse-cli hono validate --json` 与 `inspect --json` 通过静态 Schema/config、生成物、boundary 和路由策略校验。
- `validate_project` 并行调度根项目 check 与云服务分支；云服务分支先通过 Schema 检查，再做静态分析、原目录增量依赖准备和已声明的 Function `ut run check`，无 check 时明确仅完成静态分析，不回退 test；最终收尾门禁对实际源码包在独立临时目录安装、生产 build、检查产物并测试，必须通过后才交接。依赖下载失败、超时或环境异常不能当作通过。开发机或 CI 可额外运行 `qmuse-cli hono check --json` 验证 typecheck/smoke。主动检查不执行生产 build 或单测，最终门禁在实际源码包的构建目录执行声明的 `ut run test`；Agent 负责维护离线测试，失败后根据诊断修复。旧应用未配置测试入口时明确记录未执行单测；普通部署和密钥重部署不重复单测。Chat 最终云函数校验失败/受阻不能靠仅 build 自动部署；产物未命中则对固定保存版本完整校验，通过后部署，不单独当作候选异常。

如果 Musepub 中的 `check` 返回 `FUNCTION_DEPENDENCIES_NOT_READY`：

1. 静态校验通过与 Function 本地检查未执行分别保留在检查记录中；不能把后者写成失败的云端构建或检查通过；
2. 不在沙箱运行 installer、探查 Runtime/package-manager 源码、添加类型 shim 或修改业务/UI 绕过；
3. 继续 `validate_project`，由平台完成原目录依赖准备和并行检查；最终实际源码包的隔离构建仍必须通过，不因本地依赖缺失跳过；
4. 真实云端构建根据 Deployment 状态及构建日志单独验收。

## 业务检查与按需测试

- 普通 CRUD、界面和简单日志修改默认完成静态校验、平台 build 与已声明的测试；用户要求测试或涉及复杂权限、支付、事务时补充针对性测试，关注 authorization 和业务不变量。
- 多轮业务修改保留既有 Service 方法及断言；重新生成不覆盖业务文件。需要 HTTP 行为测试时使用实际 `createApp().request()`，验证新增逻辑确实被调用、失败不记成功、不重复写入和业务权限边界。
- 扩展路由或中间件时，按 [路由与中间件扩展](workflow.md#路由与中间件扩展) 核对注册顺序、相对路径和鉴权边界。有运行测试条件时，验证扩展实际执行、响应保持预期、失败不误判成功、权限拒绝和非目标请求不产生非预期副作用；不能仅凭 build/typecheck 或 `validate`/`inspect` 宣称扩展已生效。
- 表单或第三方回调按 [表单与响应](http-forms-and-responses.md#验证链路) 检查原始正文、重复字段与 path/query；需要响应透传时断言目标入口的外层状态、Content-Type 和精确正文。Execution 内部 200 不等于外层透传，服务端 HTTP 通过也不等于浏览器 Origin 已放行。
- pagination 有上限且结果确定。
- 涉及金额时不使用浮点存储/计算。
- 普通写操作不能绕过状态迁移。
- retry 有明确 idempotency 语义。
- 身份变化、上传完成或事务结果未知时，核对原 execution/回执与业务结果，不自动重投写入。文件恢复仍绑定原 project、owner、file；异步执行回执不等于持久任务/租约已实现。
- 并发写入相关的 transaction/lock 有 conflict 和 rollback test。
- 适用时 auth/session test 覆盖 identity mismatch、replay/revocation 和 disabled user。
- 存在 `authenticated` 或 `admin` 前端数据访问时，验证 [前端认证行为](auth-and-security.md#行为测试)：首屏必须先恢复 Session，恢复完成前不调用私有 API；无 Session 时展示登录/注册入口，不能呈现为业务加载失败；自动登录必须等待 `login()` 成功后才更新认证状态和调用私有 API；注册或登录失败、会话恢复为 `null` 时不能虚报已登录；私有请求的 401 与网络、超时、5xx 必须保持不同语义。仅 typecheck/build 通过不证明这些流程正确。

## 云就绪门禁

- 在读取项目和写业务 Schema 前，`qmuse-cli cloud enable --json` 已返回 `ok:true, status:enabled, enabled:true`；用户取消时没有同轮重试或改用 init 绕过。旧调用可由非 dry-run `hono init` 的兼容兜底确认 binding，但新流程不得依赖兜底。
- enable 成功只证明 dev binding 可用，不证明本地脚手架、Schema/Function 部署或 E2E 完成。
- 已释放时 enable/Hono init 没有恢复或重建环境；恢复仅通过独立 `cloud recover` 且有明确用户意图和确认。恢复成功必须有工具成功结果，点击继续不是证据；超期重建/原数据无法恢复的影响已说明，用户取消后没有绕过。
- `qmuse-cli cloud list-secrets` 显示所需 secret name 已准备，且未泄露值。
- cloud initialization 没有被报告成 Schema/Function deployment。
- 当前 backend-sync/deployment 协议已确认原生兼容 Hono。

## 部署与 E2E 门禁

只有存在真实环境证据时才能标记完成：

- 部署证据明确匹配当前应用、源码版本和目标环境。QMuse 平台开发同步使用已确认的 dev binding 与平台托管身份，不重复要求用户选择部署认证；平台生产发布须通过发布确认，模型直接部署外部实例才另行确认环境与认证方式；
- Schema/table/index/bucket 已存在且 ready；
- 精确 Function source 已部署，cloud build 成功；
- Function environment/scope/execute 配置已确认；
- 真实 Cloud Client 调用到达目标 Hono route；
- 多用户 authorization/isolation 检查通过；
- 适用的 auth/file/internal trigger/transaction 检查通过；
- 已记录 log 和 identifier，且不包含 secret 或 user data。

## 最终报告格式

进度与交付说明按实际阶段表达。流程尚未走到生成阶段时，产物未生成是正常状态，直接说明下一步业务动作；产物按当前阶段应已存在却不存在，或工具返回真实错误时，再依据证据说明问题、影响和处理方式。这不省略内部检查，也不把未生成、未部署或未验证描述为已完成。

完成后简要介绍已实现的功能和使用方式；如有实际阻塞或需要用户操作，再说明。

用户询问部署或测试状态，或任务要求部署/E2E 验收时，依据当前应用、版本和环境的真实证据回答。

## 新生成应用的公开能力验收

- 普通 todo 两个独立无登录访问者读写同一数据，不生成登录页面；仅明确账号需求才接入认证；私密但身份不明先澄清。
- public/authenticated/admin/false 接口及业务允许/拒绝分别验证；有权限的跨创建者更新成功，创建者无资格时拒绝；外部伪造角色/审批/审计/$permissions 不能扩权，表范围约束有效。
- dev Schema、prod 发布/重部署、ACL 同步后均确认表权限 []、rowSecurity false；匿名及登录客户端数据库直连均拒绝，合法函数调用成功。Hono FormAuth 保存前拒绝。
- 匿名图片上传/读取/公开 URL 成功；错误、过期、跨文件完成凭据失败；READY 重放仍需凭据；仅幂等键不能接管上传；删除/取消失败；私密/头像身份要求保持。
- Web 与目标小程序实际普通及跨分片上传成功；过期 PENDING/FAILED 清理，READY 保留。
- 单测、真实云验证和托管内容发布分开记录。存量仅在明确迁移任务中升级，更新 CLI/技能不代表线上已生效。
- 自定义内部写回在业务授权后可更新/删除，即使公开 PATCH/DELETE 为 false；未授权或未支付时不得产生数据库或外部副作用。覆盖存量迁移后的真实数据库包装与完整 HTTP 链路。
