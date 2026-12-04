// 本地起一个静态服务，用手机/浏览器打开 Make-Again-H5.html。
// 用法：node scripts/serve-h5.cjs   默认 http://127.0.0.1:5173
// 换后端地址：http://127.0.0.1:5173/?api=http://127.0.0.1:8000/api
const fs = require('node:fs')
const path = require('node:path')
const http = require('node:http')

const root = path.resolve(__dirname, '..')
const file = path.join(root, process.argv[2] || 'Make-Again-H5.html')
const port = Number(process.env.PORT) || 5173

http.createServer((req, res) => {
  const url = new URL(req.url, 'http://127.0.0.1')
  if (url.pathname === '/' || url.pathname === '/index.html') {
    let html
    try { html = fs.readFileSync(file, 'utf8') } catch (_) {
      res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' })
      return res.end('还没有构建产物，先运行 npm run build:h5')
    }
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' })
    return res.end(html)
  }
  res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' })
  res.end('not found')
}).listen(port, '127.0.0.1', () => {
  console.log(`Make Again H5: http://127.0.0.1:${port}/`)
  console.log(`连同接口调试: http://127.0.0.1:${port}/?api=http://127.0.0.1:8000/api`)
})
