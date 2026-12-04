// 本地 UI 开发：监听前端源码，自动重建 HTML 预览，浏览器自动刷新。
// 用法：node scripts/dev-preview.cjs   然后打开 http://localhost:5173
const fs = require('node:fs')
const path = require('node:path')
const http = require('node:http')
const { execFileSync } = require('node:child_process')

const root = path.resolve(__dirname, '..')
const output = 'Make-Again-预览.html'
const port = Number(process.env.PORT) || 5173
const watchDirs = ['pages', 'components', 'utils', 'assets', 'scripts']
const clients = new Set()

function build() {
  try {
    execFileSync(process.execPath, [path.join(__dirname, 'build-html-preview.cjs'), output], { cwd: root, stdio: 'pipe' })
    console.log(`[${new Date().toLocaleTimeString()}] 已重建`)
    for (const res of clients) res.write('data: reload\n\n')
  } catch (error) {
    console.error('构建失败：\n' + (error.stderr?.toString() || error.message))
  }
}

let timer
for (const dir of watchDirs) {
  fs.watch(path.join(root, dir), { recursive: true }, (_, file) => {
    if (!file || file.endsWith(output) || /dev-preview/.test(file)) return
    clearTimeout(timer)
    timer = setTimeout(build, 150)
  })
}

// 根目录的全局样式与页面配置也会影响预览。
fs.watch(root, (_, file) => {
  if (!['app.wxss', 'app.json'].includes(file)) return
  clearTimeout(timer)
  timer = setTimeout(build, 150)
})

const reloadSnippet = '<script>new EventSource("/__reload").onmessage=()=>location.reload()</script>'
http.createServer((req, res) => {
  if (req.url === '/__reload') {
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' })
    clients.add(res)
    req.on('close', () => clients.delete(res))
    return
  }
  const html = fs.readFileSync(path.join(root, output), 'utf8').replace('</body>', reloadSnippet + '</body>')
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' })
  res.end(html)
}).listen(port, () => {
  build()
  console.log(`预览地址：http://localhost:${port}  （修改 pages/ components/ scripts/preview-template.html 等文件后自动刷新）`)
})
