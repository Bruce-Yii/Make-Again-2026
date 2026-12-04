// 把三个包彻底拆成项目能用的形式：
//   1. 素材（base64）→ 独立 assets.js，不进主 bundle
//   2. 结构 → WXML 容器 + body.js
//   3. 样式 → WXSS
//   4. 脚本 → script.js，去掉内联数据，改成从 assets 取
const fs = require('fs')
const path = require('path')

const ROOT = path.resolve(__dirname, '..')
const SRC = path.join(ROOT, '_inspect')
const PAGES = path.join(ROOT, '源码/pages')

// 从脚本里抠出 `const A={...}` 这段，换成 require
function extractAssets(script, dir, name) {
  // 匹配 const A={ ... }; 到第一个顶层 }; 为止
  const start = script.indexOf('const A={')
  if (start < 0) return { script, count: 0, size: 0 }

  let depth = 0, i = start + 'const A='.length, end = -1
  for (; i < script.length; i++) {
    const ch = script[i]
    if (ch === '{') depth++
    else if (ch === '}') {
      depth--
      if (depth === 0) { end = i + 1; break }
    }
  }
  if (end < 0) return { script, count: 0, size: 0 }

  const literal = script.slice(start + 'const A='.length, end)
  let obj
  try { obj = JSON.parse(literal) } catch (e) {
    console.log(`  ${name}: JSON.parse 失败 - ${e.message.slice(0, 60)}`)
    return { script, count: 0, size: 0 }
  }

  // 写 assets.js
  const assetFile = path.join(dir, 'assets.js')
  fs.writeFileSync(assetFile, 'module.exports = ' + JSON.stringify(obj) + '\n', 'utf8')

  // 脚本里改成 require
  const replaced = script.slice(0, start) + "const A=require('./assets');" + script.slice(end)
  return { script: replaced, count: Object.keys(obj).length, size: Buffer.byteLength(literal) }
}

// 从结构里抠出 data URI
function extractBodyAssets(body) {
  const list = []
  const html = body.replace(/data:(image\/[a-z+]+);base64,([A-Za-z0-9+/=]{100,})/g, (m, mime, data) => {
    const key = 'b' + list.length
    list.push({ key, mime, data })
    return '%%' + key + '%%'
  })
  return { html, list }
}

const JOBS = [
  { name: 'mailbox', pkg: 'z3/Make-Again-信箱.html', title: '信箱' },
  { name: 'wall', pkg: 'z1/照片墙/Make-Again-照片墙.html', title: '照片墙' },
  { name: 'album', pkg: 'z2/Make-Again-时光相册与时光小屋/Make-Again-时光相册.html', title: '时光相册' }
]

for (const job of JOBS) {
  const dir = path.join(PAGES, job.name)
  fs.mkdirSync(dir, { recursive: true })

  // 直接从原始包读，保证拿到带数据的版本
  const html = fs.readFileSync(path.join(SRC, job.pkg), 'utf8')

  const styleStart = html.indexOf('<style>')
  const styleEnd = html.indexOf('</style>')
  const style = styleStart >= 0 ? html.slice(styleStart + 7, styleEnd) : ''

  const bodyStart = html.indexOf('<body>')
  const bodyEnd = html.lastIndexOf('</body>')
  const body = bodyStart >= 0 ? html.slice(bodyStart + 6, bodyEnd) : ''

  const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)]
  let script = scripts.length ? scripts[scripts.length - 1][1] : ''

  // 1. 抽出脚本里的 const A={...}
  const ex = extractAssets(script, dir, job.name)
  script = ex.script

  // 2. 抽出结构里的 data URI
  const { html: bodyClean, list } = extractBodyAssets(body)

  // 3. 把结构里的 data URI 合并进同一个 assets.js
  if (list.length) {
    const assetFile = path.join(dir, 'assets.js')
    const existing = fs.existsSync(assetFile)
      ? JSON.parse(fs.readFileSync(assetFile, 'utf8').replace(/^module\.exports = /, '').replace(/;\s*$/, ''))
      : {}
    for (const item of list) existing[item.key] = `data:${item.mime};base64,${item.data}`
    fs.writeFileSync(assetFile, 'module.exports = ' + JSON.stringify(existing) + '\n', 'utf8')
  }

  // 4. 写结构模块（运行时把 %%key%% 换回真实 URI）
  fs.writeFileSync(path.join(dir, 'body.js'),
    `const assets = require('./assets')\nconst raw = ${JSON.stringify(bodyClean)}\nmodule.exports = raw.replace(/%%(b\\d+)%%/g, (m, k) => assets[k] || m)\n`, 'utf8')

  // 5. 写样式
  fs.writeFileSync(path.join(dir, 'part-style.css'), style, 'utf8')

  // 6. 写脚本（包成函数）
  fs.writeFileSync(path.join(dir, 'script.js'),
    `// ${job.title}的交互逻辑，挂载后调用\nmodule.exports = function boot() {\n${script}\n}\n`, 'utf8')

  const size = fs.existsSync(path.join(dir, 'assets.js')) ? Math.round(fs.statSync(path.join(dir, 'assets.js')).size / 1024) : 0
  console.log(`${job.name}:  素材 ${ex.count + list.length} 项 / ${size}KB   结构 ${Math.round(Buffer.byteLength(bodyClean)/1024)}KB   脚本 ${Math.round(Buffer.byteLength(script)/1024)}KB`)
}
