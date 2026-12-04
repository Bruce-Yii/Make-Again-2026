# 本地 CLI 流程

适用于使用 Hono v2 清单的本地项目。新 `qmuse create` 模板先开发前端，只有需要持久化、业务 API、认证或文件时才创建云声明；不写占位 Schema。保留已有平台绑定与应用架构。

## 生成、导入与联调

1. 阅读项目 AGENTS.md、相关业务和 [Schema 与生成](schema-and-generation.md)，按需求编写 `.qmuse-hono/schema.json`。首次生成无需 appId。可用 `qmuse cloud init -d "业务描述"` 预查空间权益，实际准入由 import 校验；本地 `cloud enable` 是存储入口，不能替代 Hono 首次导入。
2. 首次执行 `qmuse hono init --json`，由生成器合并唯一 Function、内部表与前端客户端。已有 Hono 项目复用配置。业务表初始 `enabled:false`，在 `api.json` 仅启用本次所需操作及 public/authenticated/admin 策略。
3. 执行 `qmuse hono validate --json`、`qmuse hono inspect --json`，然后按表执行 `qmuse hono generate --table <tableId> --json`；逐表审查后可用 `--all`。按返回的 `result.entrypoints.readme` 定位项目文件，再按 `resources` 读取对应业务、类型与前端入口；具体实现遵守主技能及按需引用的规范，认证页面读取 [前端认证接入](frontend-auth.md)。
4. 按项目约定安装前端依赖，确认 `@qmuse/cloud-client` 兼容。Function 是独立 package，在其目录执行 `npm ci --ignore-scripts --no-audit --no-fund`，然后运行 `qmuse hono check --json`。依赖未就绪不算检查通过。根项目执行自身 check/build；Function 声明了业务测试时另行执行。`hono check` 不安装依赖、不执行业务单测、不部署；本地不依赖平台 `validate_project`。
5. 首次执行 `qmuse import . --cloud-mode QMUSE --confirm-cloud-service --title "业务标题"`。平台在保存版本上初始化 dev、预检并同步 Schema、构建及激活 Function。本地不调用 AppBase 管理 API，不自动创建 prod。已绑定项目继续 `qmuse import .`，更新同一应用。
6. import 返回 READY 后，React/Vite 模板通过 `qmuse dev` 联调真实 API、权限、刷新读回与平台预览；小程序使用其工程约定的开发/预览流程。Schema/Function 变更再次 import。分别核对保存版本、活动部署与业务响应；生成、构建和 READY 都不能代替业务验收。

## 已有项目与诊断

已有云端基线时，先用 `qmuse cloud schema export --json` 获取现状，再用 `qmuse cloud schema preflight --candidate <候选文件> --json` 检查演进，保留应用拥有的业务扩展与平台绑定。

有应用绑定后，密钥通过 `qmuse cloud set-secret KEY1,KEY2 --stdin` 输入 JSON；不把值放进命令参数、源码或日志。首次尚无 Function 可处于 PENDING，平台部署时注入。业务 Session 与 CLI 平台登录分开。

导入中断用 `qmuse import status <jobId> --wait` 恢复查询，失败读取 `.qmuse/last-import-error.json`，修复原因后重试；不重复创建应用。首次导入前没有真实云连接，不编造运行配置或在生产代码中用本地假 API 替代云服务。
