# 前端认证接入

用户明确要求登录、注册、恢复会话或账号头像，或经必要澄清确认采用应用账号作为身份方案后读取。普通公开页面不接入认证；登录方式遵循 [目标端限制](../SKILL.md#默认认证与数据边界)。修改后端认证机制、provider 或管理员授权时，另读 [认证与安全](auth-and-security.md)。

页面使用项目 `src/services/cloud` 导出的 `authService` 和公开类型。下文示例在本技能中维护；存量应用以实际安装的 SDK、已有 facade 和公开类型为准，不为适配示例覆盖自定义认证或编造类型 shim。

## 用户名密码认证

`register` / `login` 接收 `{ username: string, password: string }`，输入类型为 `CloudRegisterInput` / `CloudLoginInput`。表单、Hook 和调用对象统一使用 `username`，不是 `email`。

成功返回的 `CloudAuthUser` 是用户对象本身，不需要再取 `.data` 或 `.user`：

| 字段 | 类型 | 用途 |
| --- | --- | --- |
| `id` | `string` | 应用用户 ID，不是数据库行的 `$id` |
| `username` | `string` | 用户名；显示名称使用此字段，不假设存在 `name` 或 `email` |
| `avatarUrl` | `string` | 可直接用于图片的头像 URL |
| `role` | `'user' \| 'admin'` | 应用角色；业务权限仍由服务端校验 |

```ts
import { authService, type CloudAuthUser, type CloudLoginInput } from '@/services/cloud';

export const restoreUser = (): Promise<CloudAuthUser | null> => authService.restoreSession();
export const signOut = (): Promise<void> => authService.logout();
export async function submitAuth(mode: 'login' | 'register', username: string, password: string): Promise<CloudAuthUser> {
  const input: CloudLoginInput = { username, password };
  if (mode === 'register') await authService.register(input);
  return authService.login(input);
}

// 仅当认证接口必须原生 HTTP 调用时使用；普通业务继续使用现有 facade。
import { createWebSessionBridge } from '@qmuse/cloud-client/web';
const sessionBridge = createWebSessionBridge();
export async function authHttpRequest(url: string, init: RequestInit): Promise<Response> {
  const headers = new Headers(init.headers);
  for (const [key, value] of Object.entries(sessionBridge.getSessionHeaders())) headers.set(key, value);
  const response = await fetch(url, { ...init, headers, credentials: 'include' });
  sessionBridge.observeResponseHeaders(response.headers);
  return response;
}

// 外部 HTTP 验码已建立 Session，响应凭证保存后强制重新读取账号。
// 首次读取失败时，重试按钮也只调用此函数，不再次提交验证码。
export const restoreAfterExternalAuth = (): Promise<CloudAuthUser | null> => authService.restoreSession();
```

- 页面启动先等待 `restoreUser()`；返回用户后才加载私有数据，返回 `null` 时展示登录表单。异常应展示服务错误，不等同于未登录。
- `register()` 只创建账号，不建立或替换 Session。只有 `submitAuth()` 登录成功后才更新已登录状态、加载私有数据；注册成功而登录失败时，提示账号已创建并引导登录，不自动重新注册。
- 退出成功后清空页面用户和私有数据缓存；恢复会话为空时同样清空旧状态。
- 请求失败通过异常返回，私有 API 按 `UNAUTHORIZED` / `IDENTITY_BINDING_INVALID` 等身份错误码处理未登录，并兼容旧应用的 401；统一 HTTP 400 本身不触发退出。网络错误与 `INTERNAL_ERROR` 等系统错误保留服务异常语义。不记录密码或 Session，不从页面传入角色或用户 ID 代替服务端鉴权。

- 刷新 Session 或刷新后的账号读取明确返回 401/404 时，SDK 清除缓存身份与过期时间，后续请求不再因旧身份自动反复刷新。429、网络错误和5xx保留缓存身份并将原异常交给调用方，不自动重试。页面仍须在未登录时停止私有请求、保留服务异常并控制人工重试；这个处理不能替代页面请求去重或退避。
- 部分 AppBase 实例对原生 Session 续期返回 `400 / project_provider_unsupported`。只有此明确类型且 Session 仍在有效期内时，自动刷新才保留现有会话继续业务请求，并停止重复探测该续期能力；其他400、429与服务异常继续抛出。已知不可续期的会话到期后返回401 `AUTH_SESSION_EXPIRED`并清理缓存，要求重新登录。显式 `refreshSession()` 仍保留服务端不支持的错误，不伪造续期成功。
- Function 完成后，SDK按明确身份错误码 `UNAUTHORIZED`、`AUTH_REQUIRED`、`AUTH_SESSION_EXPIRED`、`IDENTITY_BINDING_INVALID` 清理该次尝试所属的缓存身份，兼容新模板的统一HTTP400及旧模板的401。保留原始状态与错误，不重放业务请求；传输层401重试后的相同拒绝也遵循此规则。旧请求的迟到拒绝不能清理后来成功建立的身份，其他业务400/401及 `INTERNAL_ERROR` 不自动清理会话。同步请求、头像和文件操作共用此规则；已完成的异步执行也按错误码清理身份，`AUTH_STATE_CHANGED` 返回 `JOB_OWNER_MISMATCH`，不重新启动任务。
- 普通业务请求、文件元数据与访问链接在返回成功响应前核对身份边界；退出、登录、显式恢复会话，或续期发现账号/角色变化后，旧请求返回 `AUTH_STATE_CHANGED`；可信账号资料响应更新角色时同样适用。同账号同角色的正常续期保留合法的在途普通请求。传输层401只在发起身份保持一致时按原策略刷新并重试一次，发现身份变化则停止，不在新账号下重投。该错误不会撤销服务端已完成的写入，应先核对业务结果再决定是否重新提交；页面仍须清理旧用户数据并取消旧任务。此检查依据SDK已经观察到的身份变化，不替代服务端鉴权，也不能发现尚未通知SDK的所有原生Cookie变化。

- 私有 `token-url` / `authenticated-url` 访问回执交付前还会只读核对原生 Account 的 owner；authenticated Blob 读取后再核对一次，并在拒绝时释放临时 URL。原生 owner 与发起账号不同则返回 `AUTH_STATE_CHANGED` 并要求显式恢复，不返回旧链接、不重投访问请求。此检查不增加公开 `public-url` 的账号读取，也不撤销已经交给调用方的链接或保证发现交付后的账号变化。
- 登录（含第三方和小程序）、退出及退出全部会话一开始就关闭旧身份边界；完成前，新业务请求、会话恢复/刷新及第二次身份变更返回 `AUTH_STATE_CHANGED`。登录成功后开放新身份，退出成功后确认匿名状态并允许公共请求；变更失败时保留真实错误，并先显式恢复会话再提交新业务。会话恢复与刷新只提交自己开始读取时所属状态的结果；旧读取的迟到成功/失败不会恢复旧用户或清理新用户，旧单在途任务的结束也不会清掉新状态下的任务。用户数据不合法时仍返回 `AUTH_USER_INVALID`并清除无效缓存，不把自身清理误报成身份切换。
- Web 入口按 AppBase endpoint 与 Project 向同源标签页发送不含凭证的会话变更通知；另一个标签页登录、退出或退出全部会话时，清理本页缓存身份与在途请求边界，新业务请求返回 `AUTH_STATE_CHANGED`，直至显式 `restoreSession()` 成功或重新登录成功；`refreshSession()` 不能确认外部身份切换。页面需清空旧用户数据，并在恢复后加载当前用户数据；不自动恢复或重放旧请求。普通请求也携带内部预期账号条件（明确匿名使用非空 `@anonymous`，避免执行链路丢弃空 Header）；公共文件入口在无 Session 时也核对条件，拒绝把旧账号意图变成匿名操作；原生核验发现账号不一致或服务端返回400或旧模板409 `AUTH_STATE_CHANGED`时同样要求显式恢复。跨源、存储不可用及绕过 QMuse 的原生会话变更仍需服务端核对预期账号；该条件不授予身份，也不会撤销服务端已执行的写入。

- Web 在准备请求、读取缓存身份及检查请求/上传身份边界时，还会读取同一作用域内的当前会话变更标记，补上丢失或延迟的 `storage` 事件；此检查不增加原生认证请求，不写入或广播新身份。显式恢复后，已观察的旧排队事件不再次清空新缓存；跨标签页变化期间返回的旧登录/恢复结果被拒绝，旧缓存 getter 返回 `null`。存储无法读取时仍沿用可用的事件通知，不能据此保证发现所有外部 Cookie 变化。
- 原生 HTTP 认证请求复用 `createWebSessionBridge()`：请求携带 `getSessionHeaders()`，响应到达后立即调用 `observeResponseHeaders(response.headers)`，完成后才恢复 SDK 会话、读取账号。保留 `credentials: 'include'`；无新兜底响应头时保留旧凭证，不读取 HttpOnly Cookie，不记录凭证。手机号验码已建立 Session，不再次创建 Session；验码成功但账号读取失败时只重试读取。
- 外部验码成功并保存响应凭证后，立即等待 `restoreAfterExternalAuth()`；返回账号才进入已登录状态，返回 `null` 展示登录表单，异常保留真实原因并提供只读取账号的重试。`user_session_already_exists` 同样先恢复已有账号，不自动删除会话。
- `restoreSession()` 重新读取账号和当前会话；`getCurrentUser()` 初始化后可能返回缓存，包括启动时的 `null`，不能作为外部验码后的首次读取。`refreshSession()` 用于刷新已有会话，不是外部验码后的恢复步骤；不得先刷新会话、忽略刷新异常再读取缓存。
- `username` 按“内部邮箱用户名 → trim 后的非空姓名 → user_ 加用户 ID 后八位”生成；空姓名允许登录，缺少有效用户 ID 仍拒绝。已有会话冲突时先恢复并读取已有账号，失败展示具体原因，不自动删除会话或宣称已切换账号。
- 页面实际使用 `user.avatarUrl` 渲染图片（如 `<img src={user.avatarUrl} alt="用户头像" />`）；只有 URL 缺失或图片加载失败时才显示 `username` 首字母兜底。不能始终只渲染首字母，也不依赖平台用户头像。
- `setAvatar({ fileId })` 在请求前检查会话并按已有策略续期。请求期间退出、重新登录或重新恢复会话后，迟到响应返回 `AUTH_STATE_CHANGED`，不覆盖更新的用户缓存；同一用户 ID 也按会话版本区分。该错误不撤销服务端已完成的头像设置，应重新读取当前账号确认结果，不直接重投修改。
- 头像提交前会通过 Account 读取原生账号，SDK 缓存与原生账号不一致时返回 `AUTH_OWNER_CHANGED`、清理旧缓存并停止提交；读取暂时失败仍返回原错误，不把依赖故障当作退出。请求携带内部预期账号条件，部署端也必须核对它与已认证账号一致，才能覆盖原生核验之后的跨标签切换；该条件不授予身份或角色。
- 浏览器兜底凭证依赖当前 origin 的 localStorage。临时预览域名改变后不能读取旧域名的凭证，可能需要重新登录；Session 尚未过期不保证跨域名免登录。存储不可用时明确展示会话恢复失败，不以延长 Session 或自动登出规避。
