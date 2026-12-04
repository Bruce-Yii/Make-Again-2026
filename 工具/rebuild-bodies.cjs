// 用压缩后的 assets.js 重新生成 body.js
// 流程：rebuild-pages（出 assets.js）→ compress-assets（压 assets.js）→ 本脚本（出 body.js）
//
// 关键设计：资源只存一份。
//   body 里的 <img src> 直接用 %%bN%% 占位；
//   资源对象作为 window.__MA_ASSETS__ 写在 body 末尾的一小段脚本里；
//   页面包自己的脚本用 window.__MA_ASSETS__ 取图。
//   这样 body.js 和 scriptSource.js 不会各存一份 base64。
const fs = require('fs')
const path = require('path')

const BASE = path.resolve(__dirname, '../源码/pages')
const JOBS = [
  { name: 'mailbox', title: '信箱' },
  { name: 'wall', title: '照片墙' },
  { name: 'album', title: '时光相册' }
]

for (const job of JOBS) {
  const dir = path.join(BASE, job.name)
  const src = path.join(dir, '_src.html')
  const assetFile = path.join(dir, 'assets.js')
  if (!fs.existsSync(src) || !fs.existsSync(assetFile)) {
    console.log(`${job.name}: 缺 _src.html 或 assets.js，跳过`)
    continue
  }

  const html = fs.readFileSync(src, 'utf8')
  const b1 = html.indexOf('<body>')
  const b2 = html.lastIndexOf('</body>')
  let body = b1 >= 0 ? html.slice(b1 + 6, b2) : ''

  // 结构里不能带脚本（脚本单独走 scriptSource）
  body = body.replace(/<script[\s\S]*?<\/script>/gi, '')

  // 去掉 body 里内嵌的其它应用（整份 html 的 base64）
  for (const tag of ['MAILBOX', 'WALL', 'ALBUM']) {
    const marker = `const ${tag}_B64="`
    const at = body.indexOf(marker)
    if (at < 0) continue
    const start = at + marker.length
    const end = body.indexOf('"', start)
    if (end < 0) continue
    body = body.slice(0, at) + `const ${tag}_B64=''` + body.slice(end + 1)
  }

  // 读压缩后的 assets
  const assets = JSON.parse(
    fs.readFileSync(assetFile, 'utf8')
      .replace(/^module\.exports = /, '').replace(/;?\s*$/, '')
  )

  // data URI → 占位 key（沿用 assets 里已有的 key，没有就新建）
  const byUri = new Map()
  for (const [k, v] of Object.entries(assets)) {
    const uri = typeof v === 'object' ? v.s : v
    if (typeof uri === 'string') byUri.set(uri, k)
  }
  let seq = 0
  const clean = body
    .replace(/data:(image\/[a-z+]+);(?:charset=utf-8;)?base64,([A-Za-z0-9+/=]{100,})/g, (m) => {
      const hit = byUri.get(m)
      if (hit) return '%%' + hit + '%%'
      const key = 'n' + (seq++)
      assets[key] = m
      byUri.set(m, key)
      return '%%' + key + '%%'
    })
    .replace(/data:(image\/svg\+xml);(?:charset=utf-8;)?(?!base64)([^"'\s)]{200,})/g, (m) => {
      const hit = byUri.get(m)
      if (hit) return '%%' + hit + '%%'
      const key = 'n' + (seq++)
      assets[key] = m
      byUri.set(m, key)
      return '%%' + key + '%%'
    })

  // body 末尾挂资源，供包自己的脚本读取
  const assetScript = `<script>window.__MA_ASSETS__=${JSON.stringify(assets)};<\/script>`
  const lines = (clean + '\n' + assetScript).split('\n').map(l => JSON.stringify(l))

  fs.writeFileSync(
    path.join(dir, 'body.js'),
    `// ${job.title}的结构。图片以 %%bN%% 占位，资源挂在 window.__MA_ASSETS__。
const raw = [
${lines.join(',\n')}
].join('\\n')
// 占位替换：把 %%bN%% 换成真实 data URI
const assets = typeof window !== 'undefined' && window.__MA_ASSETS__ ? window.__MA_ASSETS__ : {}
module.exports = raw.replace(/%%([bn]\\d+)%%/g, (m, k) => {
  const v = assets[k]
  return (v && typeof v === 'object' ? v.s : v) || m
})
`,
    'utf8'
  )

  const size = fs.statSync(path.join(dir, 'body.js')).size
  console.log(`${job.name}: body.js ${Math.round(size / 1024)}KB（资源 ${Object.keys(assets).length} 项）`)
}
