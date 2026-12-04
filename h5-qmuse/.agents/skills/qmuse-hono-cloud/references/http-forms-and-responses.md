# 表单请求与原始 HTTP 响应

涉及 urlencoded 表单、支付/第三方回调，或需要直接返回纯文本、HTML、重定向等 HTTP 响应时读取。普通 JSON CRUD 继续使用已有 Cloud Client 和生成 Service，不为这些场景全局修改响应模式。

## 请求体与路由

- 当前模板的 `parseBody` 中间件支持 JSON、`application/*+json` 与 `application/x-www-form-urlencoded`。经过该中间件的非 GET/HEAD 请求会先读取正文，再检查其 UTF-8 字节数；超过 `1024 * 1024` 字节返回 413，等于该值允许继续解析。这是脚手架的应用层限制，Hono 框架、网关及执行 API 的独立上限须另行核对。通过 `c.get('body')` 读取解析结果；表单值保持字符串，同名重复字段为字符串数组，空值保留。`+` 按表单规则解析为空格，字面加号须编码为 `%2B`；不要再手工 decode 一次。
- 支付通知验签等需要原文时，使用 `await c.req.text()` 读取 Hono 缓存的原始正文，不从解析对象重新编码、`JSON.stringify` 或再次消费 `c.req.raw` 的流。验签、金额、订单与幂等校验仍由业务实现；诊断回显成功不代表支付成功。
- 表单发送端保留真实 Content-Type 和原始正文；不能为适配只接受 JSON 的调用器而把整段表单包进 JSON。接入前核对当前 transport 是否支持原始 body，必要时在现有 host/transport 边界实现专用 HTTP 调用，业务页面仍通过 `src/services/cloud` 使用它。前端调用的地址和函数 ID 沿用运行时配置；前端相对 `/api` 只有在已配置代理时才会到达函数，不能凭页面同源推断。
- 入口兼容 JSON 正文中的 `_function_path` / `_function_query`；仅在实际存在时使用，不能假定平台总会注入。有 `_function_path` 时优先作为内部路由路径；`_function_query` 替换运行时 query，数组按同名重复参数编码，不重复注入或解码字段值。没有元数据时沿用运行时 `req.path` / `req.url` / `req.query`，正文保持原样。业务通过 `c.req.path`、`c.req.query()` / `c.req.queries()` 读取，重复 query 不压成单值；同名表单字段是普通业务数据，不用于改写路由。
- 通用 body 中间件不接收 `multipart/form-data`，文件继续走现有 fileService/上传接口。支持 urlencoded 不等于支持任意 multipart、二进制或流传输。

已挂载 `parseBody` 的路由可以同时读取两种表示：

```ts
const rawBody = await c.req.text(); // 原始表单文本，供协议规定的验签流程使用。
const fields = c.get('body'); // unknown；校验后使用 string / string[] 字段。
```

模板 `parseBody` 与 Hono 自带的 `c.req.parseBody()` 不是同一接口。复用模板解析结果，不再接入第二套解析器或把表单交给 `c.req.json()`。按业务协议检查必填字段、类型和重复字段，不能只做 TypeScript 类型断言后视为可信；数字和布尔值由业务显式转换。验签采用对应协议的原文或字段规范化算法，不因拿到了原文就跳过协议要求。

第三方回调需注册在适用的授权入口，不能先被应用 Session 通配鉴权拦住，也不能为放行回调而关闭其他路由鉴权。按 [路由扩展](workflow.md#路由与中间件扩展) 核对完整路径、注册顺序和自己的来源/签名校验；保留 body 大小限制。

现有 `registerPublicRoutes` 挂载在 `/api/auth`，其中注册 `/provider-notify` 的完整路径为 `/api/auth/provider-notify`。需要 `/api/provider-notify` 等其他路径时，在应用中显式挂载回调路由及 `parseBody`，放在不适用的 Session 通配鉴权之前；不能把路由放进 `registerAuthenticatedRoutes` 后期待第三方携带应用 Session。

## 第三方调用的公网入口

第三方调用统一使用线上 AppBase 直达入口，endpoint 固定为 `https://appbase-qmuse.oceanbase.com/v1`，完整 URL 为 `https://appbase-qmuse.oceanbase.com/v1/functions/{functionId}/project/{projectId}/executions/params{routePath}`。项目与物理函数 ID 使用当前应用绑定，`routePath` 是上述完整 Hono 路径。共享云服务的物理函数 ID 不一定是逻辑名 `qmuse-cloud-api`。不使用预览页面地址推导入口，不写死其他应用的项目或函数 ID。先核对 HTTP 方法、匿名执行权限与实际路由，再交给第三方；URL 长度等限制由对应业务协议校验。

## 函数响应与平台外层响应

Hono 返回的状态、响应头和正文先经过 Function 入口，再经过执行 API。当前模板入口对 JSON 使用 `res.json`，其他文本使用 `res.send`，均传入 Hono 的状态与响应头；这不保证执行 API 一定直接返回它们。默认执行结果可能仍为 HTTP 201 的 Execution JSON，内部 `responseStatusCode: 200` 与 `responseBody: "success"` 不能算调用方收到了 HTTP 200 / `success`。

上述直达入口通过**函数响应头** `x-function-response-passthrough: true` 开启该响应的透传。需要原始 HTTP 响应的路由显式设置该头；它不是客户端请求头，也不是 JSON 正文字段。仅设置 Content-Type 不够，不假定控制台必有对应设置。

Hono 路由在完成业务判断、取得 `reply` 后可这样构造纯文本响应：

```ts
// reply 是业务校验产生的 'success' 或 'fail'，不是固定模拟成功。
return new Response(reply, {
  status: 200,
  headers: {
    'content-type': 'text/plain; charset=utf-8',
    'x-function-response-passthrough': 'true',
  },
});
```

也可用 `c.header(...)` 设置上述响应头后 `return c.body(reply, 200)`。Hono 可以返回原生 `Response`，但它仍会经过 Function 适配器和执行 API，不能只返回 `new Response(...)` 就认为已绕过外层包装。这里的原始响应指目标调用方收到协议要求的状态、响应头与文本正文，不承诺 Response 对象或任意字节流原样穿透；当前入口会读取 `response.text()`，二进制、流式响应需要另行适配。

成功与失败分支都需满足回调协议；默认 `onError` 返回 JSON，预期的验签/业务拒绝应在回调业务中明确转换为协议响应，异常不得固定回复成功。若协议要求 urlencoded 响应，正文可为 `code=0&message=ok`，同时设置 `application/x-www-form-urlencoded`；不要套 `{ data: ... }` 或 JSON 字符串。HTML 使用 `text/html; charset=utf-8`，重定向按协议返回 3xx 与 `Location`，目标响应同样需透传头，不统一改为 200。已有入口若丢失这些值，修复该应用的入口适配并验证；不要把所有 JSON 业务接口全局切换为透传。

## 验证链路

按本次接口选择以下检查，保留合成数据和必要结果，不输出完整请求、认证头或支付密钥：

- 表单检查原始 Content-Type/body、实际 path、重复 query，以及中文、空格、`%2B`、重复字段、空值和 `%26`/`%3D`；既看原文是否保留，也看解析值是否正确。
- 本地通过完整 `createApp().request()` 验证路由能到达，断言响应状态、Content-Type、透传头和精确正文；需要改入口时再验证 `res.send` / `res.json` 收到的参数。单测与 mock 不证明平台已支持透传。
- 部署后请求上述线上 AppBase 直达入口，核对当前部署和**外层** HTTP 状态、Content-Type、正文；纯文本成功例应是外层 200、text/plain、精确 `success`，不能 trim、JSON 解包后再判为直接透传。验证失败分支；HTML、重定向分别核对对应 Content-Type、状态和 Location，检查重定向时不要自动跟随而遗漏首个响应。需要区分响应模式时保留未加头的 JSON 接口作对照。
- 浏览器调用还需实际验证 Origin。OPTIONS 成功不能证明实际请求可用；`general_unknown_origin` / `Invalid Origin` 应在已授权的目标项目登记准确的 Web 主机名，再复测实际请求，不能通过改成 no-cors 或加响应透传头解决。服务端 HTTP 验证与浏览器验证分别报告。

报告区分“模板/测试通过”“部署已激活”“目标公网响应已透传”“浏览器已可用”和“真实支付已完成”。修改技能不会更新存量应用的 create-once 源码或已部署函数；按任务范围显式迁移并重新部署、验证。
