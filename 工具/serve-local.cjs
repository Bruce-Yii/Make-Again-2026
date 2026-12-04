// 本地静态服务：让四个应用走 http:// 而不是 file://，
// 这样 localStorage、字体、canvas 的行为和线上更接近。
const fs = require('node:fs')
const path = require('node:path')
const http = require('node:http')

const root = process.argv[2]
const port = Number(process.env.PORT) || 5174
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.json': 'application/json; charset=utf-8', '.webp': 'image/webp' }

http.createServer((req, res) => {
  const url = new URL(req.url, 'http://127.0.0.1')
  let name = decodeURIComponent(url.pathname)
  if (name === '/' || name === '') name = '/index.html'
  const file = path.join(root, name)
  // 防目录穿越
  if (!file.startsWith(root)) { res.writeHead(403); return res.end('forbidden') }
  fs.readFile(file, (err, data) => {
    if (err) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' })
      return res.end('not found: ' + name)
    }
    res.writeHead(200, {
      'Content-Type': TYPES[path.extname(file).toLowerCase()] || 'application/octet-stream',
      'Cache-Control': 'no-store'
    })
    res.end(data)
  })
}).listen(port, '127.0.0.1', () => {
  console.log(`本地试装: http://127.0.0.1:${port}/`)
  console.log(`  信箱      http://127.0.0.1:${port}/信箱.html`)
  console.log(`  照片墙    http://127.0.0.1:${port}/照片墙.html`)
  console.log(`  时光相册  http://127.0.0.1:${port}/时光相册.html`)
  console.log(`  时光小屋  http://127.0.0.1:${port}/时光小屋.html`)
})
