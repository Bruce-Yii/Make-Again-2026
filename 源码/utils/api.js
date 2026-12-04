// 后端请求层：微信登录换 token、自动带 Authorization、401 重新登录一次、
// 写请求带 request_id（同一次操作重试时复用，后端据此去重）、202 处理中时轮询回执。
const { apiBase, isH5 } = require('./config')

const AUTH_KEY = 'ma_auth'
let loginPromise = null

function apiError(code, message, extra) { return Object.assign(new Error(message), { code }, extra || {}) }
function newRequestId() { return 'r' + Date.now().toString(36) + Math.random().toString(36).slice(2, 10) }
function sleep(ms) { return new Promise(resolve => setTimeout(resolve, ms)) }

// 登录态和后端地址绑定：换了地址（联调 ↔ 正式）就当没登录，避免把 token 发给另一台服务器。
function readAuth() {
  try { const auth = wx.getStorageSync(AUTH_KEY); return auth && auth.token && auth.base === apiBase() ? auth : null } catch (_) { return null }
}
function saveAuth(auth) { wx.setStorageSync(AUTH_KEY, auth) }
function clearAuth() { try { wx.removeStorageSync(AUTH_KEY) } catch (_) {} }
function currentUserId() { const auth = readAuth(); return auth ? auth.userId : '' }

const FRIENDLY = {
  NETWORK: '网络好像断开了，请检查后再试。',
  TIMEOUT: '回应得有点慢，请稍后再试。',
  RATE_LIMITED: '操作有点频繁，休息一下再试。',
  CONVERSATION_BUSY: '上一句话我还在想，稍等一下。',
  SERVER: '服务暂时开小差了，请稍后再试。'
}

// wx.request 不支持 PATCH：PATCH/DELETE 一律用 POST 发，后端按 X-HTTP-Method-Override 还原。
function rawRequest(method, path, data, options) {
  const auth = options.auth === false ? null : readAuth()
  const override = method === 'PATCH' || method === 'DELETE'
  return new Promise((resolve, reject) => {
    wx.request({
      url: apiBase() + path, method: override ? 'POST' : method, data, timeout: options.timeout || 30000,
      header: Object.assign({ 'content-type': 'application/json' }, override ? { 'X-HTTP-Method-Override': method } : {}, auth ? { Authorization: 'Bearer ' + auth.token } : {}),
      success: res => resolve(res),
      fail: err => reject(apiError(/timeout/i.test(err.errMsg || '') ? 'TIMEOUT' : 'NETWORK', /timeout/i.test(err.errMsg || '') ? FRIENDLY.TIMEOUT : FRIENDLY.NETWORK))
    })
  })
}

function errorFrom(res) {
  const body = res.data || {}
  const detail = body.detail
  const info = detail && typeof detail === 'object' && !Array.isArray(detail) ? detail : {}
  const code = info.code || (res.statusCode >= 500 ? 'SERVER' : 'HTTP_' + res.statusCode)
  const message = FRIENDLY[code] || info.message || (typeof detail === 'string' ? detail : '') || FRIENDLY.SERVER
  return apiError(code, message, { status: res.statusCode, detail: info })
}

// H5 没有微信登录：本机生成一个访客账号，首次注册、之后登录，token 和小程序一样存本地。
const H5_ACCOUNT_KEY = 'ma_h5_account'
function h5Account() {
  try {
    const saved = JSON.parse(localStorage.getItem(H5_ACCOUNT_KEY) || 'null')
    if (saved && saved.username && saved.password) return saved
  } catch (_) {}
  const seed = Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4)
  const account = { username: 'h5_' + seed, password: 'h5-' + seed + '-pass' }
  try { localStorage.setItem(H5_ACCOUNT_KEY, JSON.stringify(account)) } catch (_) {}
  return account
}

async function h5Post(path, body) {
  let res
  try {
    res = await fetch(apiBase() + path, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body)
    })
  } catch (_) {
    throw apiError('NETWORK', '暂时连不上服务，请稍后再试。')
  }
  const text = await res.text()
  let data = text
  try { data = JSON.parse(text) } catch (_) {}
  return { statusCode: res.status, data }
}

async function h5Login() {
  const account = h5Account()
  let res = await h5Post('/auth/register', account)
  if (res.statusCode === 409) res = await h5Post('/auth/login', account)
  if (res.statusCode !== 200 || !res.data || !res.data.token) throw errorFrom(res)
  const auth = { token: res.data.token, userId: res.data.user_id, base: apiBase(), at: Date.now() }
  saveAuth(auth)
  return auth
}

function login() {
  if (loginPromise) return loginPromise
  if (isH5()) {
    loginPromise = h5Login()
    const doneH5 = () => { loginPromise = null }
    loginPromise.then(doneH5, doneH5)
    return loginPromise
  }
  loginPromise = new Promise((resolve, reject) => {
    wx.login({ timeout: 10000, success: resolve, fail: () => reject(apiError('WECHAT_LOGIN_FAILED', '微信登录没有完成，请重试。')) })
  }).then(result => {
    if (!result.code) throw apiError('WECHAT_LOGIN_FAILED', '微信登录没有完成，请重试。')
    return rawRequest('POST', '/auth/wechat', { code: result.code }, { auth: false })
  }).then(res => {
    if (res.statusCode !== 200) throw errorFrom(res)
    const auth = { token: res.data.token, userId: res.data.user_id, base: apiBase(), at: Date.now() }
    saveAuth(auth)
    return auth
  })
  const done = () => { loginPromise = null }
  loginPromise.then(done, done)
  return loginPromise
}

function ensureLogin() { const auth = readAuth(); return auth ? Promise.resolve(auth) : login() }

// 处理中（202）：按回执轮询，最多约 60 秒。
async function waitOperation(requestId) {
  for (let i = 0; i < 30; i++) {
    await sleep(i < 5 ? 1000 : 2000)
    let res = await rawRequest('GET', '/operations/' + encodeURIComponent(requestId), undefined, {})
    if (res.statusCode === 401) { clearAuth(); await login(); res = await rawRequest('GET', '/operations/' + encodeURIComponent(requestId), undefined, {}) }
    if (res.statusCode !== 200) throw errorFrom(res)
    const op = res.data
    if (op.status === 'completed') return op.result
    if (op.status === 'failed') throw errorFrom({ statusCode: 400, data: { detail: op.error && op.error.detail ? op.error.detail : op.error } })
  }
  throw apiError('TIMEOUT', FRIENDLY.TIMEOUT)
}

async function request(method, path, data, options) {
  options = options || {}
  const write = method !== 'GET'
  let body = data
  if (write) body = Object.assign({ request_id: options.requestId || newRequestId() }, data || {})
  if (options.auth !== false) await ensureLogin()
  let res = await rawRequest(method, path, body, options)
  if (res.statusCode === 401 && options.auth !== false) {
    clearAuth()
    await login()
    res = await rawRequest(method, path, body, options)
  }
  if (res.statusCode === 202 && body && body.request_id) return waitOperation(body.request_id)
  if (res.statusCode < 200 || res.statusCode >= 300) throw errorFrom(res)
  return res.data
}

// 上传文件（语音、照片）：wx.uploadFile 不走 JSON，request_id 放在表单字段里。
async function upload(path, filePath, fields, options) {
  options = options || {}
  await ensureLogin()
  const formData = Object.assign({ request_id: options.requestId || newRequestId() }, fields || {})
  const send = () => new Promise((resolve, reject) => {
    const auth = readAuth()
    wx.uploadFile({
      url: apiBase() + path, filePath, name: options.name || 'file', formData, timeout: options.timeout || 60000,
      header: auth ? { Authorization: 'Bearer ' + auth.token } : {},
      success: res => { let parsed = res.data; try { parsed = JSON.parse(res.data) } catch (_) {} resolve({ statusCode: res.statusCode, data: parsed }) },
      fail: () => reject(apiError('NETWORK', FRIENDLY.NETWORK))
    })
  })
  let res = await send()
  if (res.statusCode === 401) { clearAuth(); await login(); res = await send() }
  if (res.statusCode === 202) return waitOperation(formData.request_id)
  if (res.statusCode < 200 || res.statusCode >= 300) throw errorFrom(res)
  return res.data
}

module.exports = {
  request, upload, login, ensureLogin, clearAuth, readAuth, currentUserId, newRequestId,
  get: (path, options) => request('GET', path, undefined, options),
  post: (path, data, options) => request('POST', path, data, options),
  patch: (path, data, options) => request('PATCH', path, data, options),
  del: (path, data, options) => request('DELETE', path, data, options)
}
