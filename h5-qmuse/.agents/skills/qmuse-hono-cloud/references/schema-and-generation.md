# Schema 与代码生成

创建或修改表、索引、API 暴露策略或生成 CRUD 时，读取本指南。

## 数据事实与 API 策略分离

`.qmuse-hono/schema.json` 负责：

- database ID 和 table ID；
- column、类型、required/default 语义；
- index；
- table/row security 与 permission；
- 唯一 `qmuse-cloud-api` Function 声明和 scopes。

`.qmuse-hono/api.json` 负责：

- Function ID/prefix；
- 默认/最大 API page size；
- 表是否参与 API 生成；
- 外部 resource 名称与 internal-only 状态；
- 允许的 CRUD operation 和 access mode；
- filter 和 sort；不再支持 ownershipField。

不要在 API 配置中重复数据事实，也不要引用 Schema 中不存在的 table/column。

## Canonical Schema 示例

首次 `init` 前，`functions` 应省略或为 `[]`。以下示例表达公开共享业务表的规范结构，不应原样复制成占位业务：

```json
{
  "databaseId": "qmuse-app-db",
  "tables": [
    {
      "tableId": "orders",
      "name": "Orders",
      "rowSecurity": false,
      "permissions": [],
      "columns": [
        {
          "key": "status",
          "type": "string",
          "size": 32,
          "format": "enum",
          "elements": [
            "draft",
            "paid"
          ],
          "required": false
        },
        {
          "key": "totalMinor",
          "type": "integer",
          "size": 8,
          "required": false
        }
      ],
      "indexes": [
        {
          "key": "idx_status",
          "type": "key",
          "attributes": [
            "status"
          ]
        }
      ]
    }
  ],
  "functions": []
}
```

必须遵守：

- 新项目默认使用 `qmuse-app-db`；已有 READY Schema 沿用原 `databaseId`，不得为套用示例修改它。
- 表标识使用 `tableId`，不是 `id`。
- 业务表 table permission 和新行权限均为 `[]`；关闭 rowSecurity，禁止客户端直连，接口及 CRUD 业务逻辑执行 public/authenticated/admin 授权。
- index 使用 `attributes` 指向业务 column；不要用其他字段名。
- index 不能引用系统字段 `$createdAt`。API sort 可以允许 `$createdAt`，但不能为它声明 Schema index。
- enum 使用 `type: "string"`、`format: "enum"` 和 `elements`。
- 数组使用元素 `type` 加 `array:true`，不是 `type:"array"`；整数、布尔、格式和 nullable 以生成类型和校验契约为准，不通过取整、字符串强转或重复解码来绕过校验。
- `required: true` 的 column 不能同时声明 `default`。
- 业务新增必填字段优先保持物理 `required:false` 且不声明 default，并在前端和 Service 校验；生成的可选输入本身不保证业务必填。已有表仅允许追加此类字段，不能修改或删除旧约束、索引和表定义。
- 首次 `init` 前不要手写 Function 声明；让 CLI 合并它。

## 时间字段与整数范围

- 日期时间优先使用 `type:"datetime"`，传递带明确时区的 ISO 字符串。数值时间戳和时长要先确定单位，前端、Service、筛选和排序保持一致；不能为规避报错将毫秒偷偷改成秒。
- 业务确需 `Date.now()` 这类毫秒整数时，新字段显式声明 `type:"integer",size:8`；例如 `{ "key":"lastActiveAtMs", "type":"integer", "size":8, "signed":true, "required":false }`，不声明 default。`size` 是字节宽度，不是字符串长度或业务最大值。
- `size:4` 的 signed 校验遵循 AppBase 默认范围 `-2147483647..2147483647`，不放行数据库会拒绝的 `-2147483648`；unsigned 生成为 `0..4294967295`，仍须以目标实例实际列契约验证。`signed` 必须为布尔值。生成的输入和业务数据库写入校验共用字段契约，数组逐元素检查；64 位整数仍只能通过 JavaScript `number` 表达安全整数，不承诺完整 int64/uint64 精度。
- 省略 size 保留历史 Schema，并产生 `SCHEMA_INTEGER_SIZE_UNSPECIFIED` 警告；这时安全整数校验不能证明实际云端列宽。不得根据字段名称猜单位、将既有整数全部改为 64 位，或为消除警告改写 READY 约束。
- Service 内部计算的时间值也必须满足字段契约；使用既有 `ctx.db` 写入，不绕过它使用原始数据库客户端。仅通过请求参数校验，不能覆盖 Service 自行生成的 `Date.now()`。
- 原字段范围不合适时，遵循候选预检流程，优先追加可选、无 default 的适当时间字段；保留旧字段及全部旧表，核实历史单位和旧必填约束后调整兼容读写。不能直接修改既有字段的 type、size、signed、索引或 databaseId。
- 本地 validate、生成和 Function test 通过不代表云端列宽已生效。同步并激活部署后，用实际字段写入、读回原时间值验证单位和精度。已有应用的 create-once `core/domain-db.ts` 不会因重新生成自动升级，需保留业务扩展并核对写入保护是否已接入。

## 业务字段与审计

生成器不要求业务表包含 owner 字段、归属索引或审计列，也不从字段名推断权限。按实际业务需求设计角色、审批和状态字段，Service 明确校验谁能执行什么操作。已有业务字段保留，不因授权模型调整删列。

`creatorId`/`modifierId` 若声明，物理列须为可选 `string(36)`，不接受客户端值，由可信 Function 在相关写操作中填充。表权限和新行权限均为 `[]`，rowSecurity 为 false。不再保留默认 ownerId 或 ownershipField 特殊语义；旧配置必须先迁移业务再显式移除。已有 Schema 中的 ownerId 不自动删列，保留时是普通业务字段。BusinessDb 按目标表应用可写字段和审计配置，允许跨 Schema 业务表操作。

## API 配置示例

该示例只用于说明结构，不代表应该盲目生成同名表：

```json
{
  "version": 1,
  "function": {
    "id": "qmuse-cloud-api",
    "prefix": "/api"
  },
  "api": {
    "defaultLimit": 20,
    "maxLimit": 100
  },
  "tables": {
    "orders": {
      "enabled": true,
      "resource": "orders",
      "internal": false,
      "operations": {
        "list": true,
        "get": true,
        "create": true,
        "update": true,
        "delete": true
      },
      "access": {
        "list": "public",
        "get": "public",
        "create": "public",
        "update": "public",
        "delete": "public"
      },
      "filters": [
        "status"
      ],
      "sort": [
        "$createdAt",
        "status"
      ]
    },
    "user_auth": {
      "enabled": true,
      "internal": true
    }
  }
}
```

支持的 policy 值为 `authenticated`、`public`、`admin` 和 `false`。初始化默认 public；authenticated 校验 Session，admin 在 Session 后校验服务端 admin label，false 不注册接口。操作权限在可编辑的业务 Service 中实现，通用 CRUD/repository/db 不检查记录权限。旧 owner 值返回 `TABLE_ACCESS_MODE_INVALID` 并提示将实际业务权限迁入 Service 后显式选择接口访问模式，不自动转换；迁移步骤见 [认证与安全](auth-and-security.md#存量脚手架迁移到-040)。

`--all` 只选择 `enabled: true` 且 `internal: false` 的表。auth、idempotency、lock、outbox 和 policy 等 internal 表不得生成外部 CRUD。

## Function 声明

让 `init` 合并声明，不要手工拼装。当前生成器校验：

- 有且只有一个 Function：`qmuse-cloud-api`；
- runtime 为 `node-22`；
- entrypoint 为 `dist/index.js`；
- source path 为 `functions/qmuse-cloud-api`；
- `execute: ["any"]`，以便明确允许匿名访问的认证 bootstrap 能进入 Hono；
- 包含必需的 database/table/row scopes，以及单独论证过的 auth/storage scopes。

`execute: ["any"]` 不是路由授权。Hono 按业务接口的 access 挂载 public/authenticated/admin 授权；公开共享 CRUD 与 public-file 上传/读取无需 Session，受保护接口验证身份，业务 Service 判断实际操作权限。

## 安全命令顺序

下面每一行都必须作为独立 Bash 调用执行。Musepub 的 init 已包含本地 dry-run；仅需预览计划或不确定生成影响时，才额外执行对应命令的 `--dry-run`：

```bash
qmuse-cli hono init --json
qmuse-cli hono validate --json
qmuse-cli hono inspect --json
qmuse-cli hono generate --table <table-id> --json
```

Function 依赖已在开发机或 CI 准备好时，另行执行 `qmuse-cli hono check --json`；在 Musepub 沙箱缺少 Function 本地依赖不阻断前端检查或 AppBase 云端构建。`validate` 已覆盖静态生成物与前端边界。

只有逐表审查 policy 后才使用 `--all`。只有确认冲突来自手改 CLI-managed generated file，并审查计划后，才使用 `--force`；它永远不授权覆盖 custom/create-once 代码。

Musepub 当前 公共数据库模块 的 `normalizeProductSchema` 将物理审计列标准化为可选 `string(36)`，显式声明 `required: true` 会触发 `APPWRITE_AUDIT_COLUMN_CONFLICT`。因此审计列必须声明 `required: false`、不得以 `system` 标记或旧 `@qmuse/appwrite-runtime-sdk` 的写入过滤规则替代物理 Schema 约束；业务字段及赋值规则按实际业务需求决定，不推断归属权限。Function 在每次相关写操作中从可信身份写入审计字段，前端不得填写。若 CLI 仍报 `AUDIT_FIELD_NOT_REQUIRED`，是旧 CLI 与宿主的契约冲突，不能改回必填或反复尝试 preflight，应保留诊断并要求升级兼容 CLI。

## CLI 语法之外的业务设计检查

- unique constraint 与业务唯一性和归一化规则一致；
- 大规模 filter/sort 有兼容的 index 策略；
- cursor pagination 有确定性的 tie-breaker；
- 金额使用整数最小货币单位，并按需记录 currency；
- 普通 PATCH 无法绕过状态迁移；
- idempotency record 有 scope/key 唯一规则，以及响应缓存/恢复策略；
- lock/stock update 有原子冲突策略；
- internal 表没有宽泛的终端用户 permissions；
- 敏感 hash/token 不进入 API response type。

AppBase 特有的 column/index/permission 约束以本指南、CLI diagnostics 和当前安装包的类型定义为准；这些来源未覆盖的 SDK 行为不得猜测。

## 默认公开共享建模

普通 todo 等需求不声明 ownerId，表权限 `[]`、rowSecurity `false`，各 CRUD 操作 `access` 使用 `public`。审计身份列若存在必须可空，公开请求不伪造身份。业务受限操作由 Service 根据真实权限条件授权，不因创建了记录而自动获得权限。所有请求输入拒绝身份和授权字段；业务资源不能使用 auth/files/admin/health 路径或内部表。
