// Make Again 比赛版 · 反向代理
// 作用：比赛版 H5 与微信云开发同源调用，由这个函数去访问 makeagain.edsionc.top，
// 绕开浏览器跨域限制。不做任何数据落库，只转发。
const https = require('https')
const { URL } = require('url')

const BACKEND = 'https://makeagain.edsionc.top/api'

function requestBackend(targetPath, method, headers, body) {
  return new Promise((resolve, reject) => {
    const url = new URL(BACKEND + targetPath)
    const payload = body === undefined || body === null ? undefined : body
    const req = https.request(
      {
        hostname: url.hostname,
        path: url.pathname + url.search,
        method,
        headers: Object.assign({ host: url.hostname }, headers, payload ? { 'content-length': Buffer.byteLength(payload) } : {}),
        timeout: 60000
      },
      (res) => {
        const chunks = []
        res.on('data', (chunk) => chunks.push(chunk))
        res.on('end', () => resolve({ statusCode: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }))
      }
    )
    req.on('timeout', () => req.destroy(new Error('backend timeout')))
    req.on('error', reject)
    if (payload) req.write(payload)
    req.end()
  })
}

exports.main = async (event = {}) => {
  const cors = {
    'Access-Control-Allow-Origin': event.headers?.origin || '*',
    'Access-Control-Allow-Methods': 'GET,POST,PATCH,DELETE,OPTIONS',
    'Access-Control-Allow-Headers': 'content-type,authorization,x-http-method-override',
    'Access-Control-Max-Age': '86400'
  }

  // 预检直接返回，不打后端
  if ((event.httpMethod || 'GET').toUpperCase() === 'OPTIONS') {
    return { statusCode: 204, headers: cors, body: '' }
  }

  // 路径：/proxy/xxx 或 /xxx 都能用
  let path = event.path || event.requestContext?.path || '/'
  path = path.replace(/^\/proxy/, '') || '/'
  const method = (event.httpMethod || 'GET').toUpperCase()
  const incoming = event.headers || {}
  const headers = {}
  if (incoming['content-type']) headers['content-type'] = incoming['content-type']
  if (incoming['authorization']) headers['authorization'] = incoming['authorization']
  if (incoming['x-http-method-override']) headers['x-http-method-override'] = incoming['x-http-method-override']
  let body = event.body
  if (event.isBase64Encoded && typeof body === 'string') body = Buffer.from(body, 'base64').toString('utf8')

  try {
    const res = await requestBackend(path, method, headers, body)
    return {
      statusCode: res.statusCode,
      headers: Object.assign({}, cors, { 'content-type': res.headers['content-type'] || 'application/json' }),
      body: res.body.toString('utf8'),
      isBase64Encoded: false
    }
  } catch (error) {
    return {
      statusCode: 502,
      headers: Object.assign({}, cors, { 'content-type': 'application/json' }),
      body: JSON.stringify({ detail: { code: 'PROXY_FAILED', message: String(error && error.message) } })
    }
  }
}
