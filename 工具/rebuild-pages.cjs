// 从原始单文件 html 重新拆出 body / style / script
// 输出到 源码/pages/<name>/，供页面运行时使用
const fs = require('fs')
const path = require('path')

const BASE = path.resolve(__dirname, '../源码/pages')
const JOBS = [
  { name: 'mailbox', title: '信箱' },
  { name: 'wall', title: '照片墙' },
  { name: 'album', title: '时光相册' }
]

function split(html) {
  const s1 = html.indexOf('<style>')
  const s2 = html.indexOf('</style>')
  const style = s1 >= 0 ? html.slice(s1 + 7, s2) : ''
  const b1 = html.indexOf('<body>')
  const b2 = html.lastIndexOf('</body>')
  const body = b1 >= 0 ? html.slice(b1 + 6, b2) : ''
  const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)]
  const script = scripts.length ? scripts[scripts.length - 1][1] : ''
  return { style, body, script }
}

for (const job of JOBS) {
  const dir = path.join(BASE, job.name)
  const src = path.join(dir, '_src.html')
  if (!fs.existsSync(src)) { console.log(job.name + ': 缺 _src.html'); continue }

  const html = fs.readFileSync(src, 'utf8')
  const { style, body: rawBody, script } = split(html)

  // 原始单文件里，<script> 可能在 </body> 之前，于是它同时落进了 body。
  // 结构里不能带脚本：脚本单独走 script.js，否则会重复声明。
  const body = rawBody.replace(/<script[\s\S]*?<\/script>/gi, '')

  // 0. 先清掉 body 里内嵌的其它应用（整个 html 的 base64，动辄几 MB）
  //    它们在项目里是独立页面，不该被复制进来。
  let bodyCleanSrc = body
  const embeddedInBody = []
  for (const tag of ['MAILBOX', 'WALL', 'ALBUM']) {
    const marker = `const ${tag}_B64="`
    const at = bodyCleanSrc.indexOf(marker)
    if (at < 0) continue
    const start = at + marker.length
    const end = bodyCleanSrc.indexOf('"', start)
    if (end < 0) continue
    embeddedInBody.push(tag)
    bodyCleanSrc =
      bodyCleanSrc.slice(0, at) +
      `const ${tag}_B64=''` +
      bodyCleanSrc.slice(end + 1)
  }
  if (embeddedInBody.length) console.log(`  ${job.name}: body 里移除 ${embeddedInBody.join(', ')}`)

  // 1. 样式
  fs.writeFileSync(path.join(dir, 'part-style.css'), style, 'utf8')

  // 2. body：抽出 data URI 到 assets
  //    两种格式都要处理：
  //      data:image/webp;base64,xxxx           （二进制，长）
  //      data:image/svg+xml;charset=utf-8,%3C  （URL 编码的 SVG，也很长）
  const list = []
  const bodyClean = bodyCleanSrc
    .replace(
      /data:(image\/[a-z+]+);(?:charset=utf-8;)?base64,([A-Za-z0-9+/=]{100,})/g,
      (m, mime, data) => {
        const key = 'b' + list.length
        list.push({ key, mime, data })
        return '%%' + key + '%%'
      }
    )
    .replace(
      /data:(image\/svg\+xml);(?:charset=utf-8;)?(?!base64)([^"'\s)]{200,})/g,
      (m, mime, data) => {
        const key = 'b' + list.length
        list.push({ key, mime, data, encoded: true })
        return '%%' + key + '%%'
      }
    )

  // 3. script：抽出 const A={...}
  let scriptClean = script
  let assetObj = {}
  const aStart = script.indexOf('const A=')
  if (aStart >= 0) {
    let depth = 0, i = aStart + 'const A='.length, end = -1
    for (; i < script.length; i++) {
      const ch = script[i]
      if (ch === '{') depth++
      else if (ch === '}') { depth--; if (depth === 0) { end = i + 1; break } }
    }
    if (end > 0) {
      const literal = script.slice(aStart + 'const A='.length, end)
      try {
        assetObj = JSON.parse(literal)
        scriptClean = script.slice(0, aStart) + "const A=require('./assets');" + script.slice(end)
      } catch (e) {
        console.log(`  ${job.name}: const A 解析失败 ${e.message.slice(0, 50)}`)
      }
    }
  }

  // 3b. 去掉内嵌的其它应用（照片墙把整个信箱以 base64 塞了进来，2.4MB）
  //     这些应用在项目里是独立页面，运行时用 iframe 指向页面地址即可。
  //     注意：用字符串切分而不是正则，2.4MB 的 base64 正则会爆栈。
  const embedded = []
  for (const tag of ['MAILBOX', 'WALL', 'ALBUM']) {
    const marker = `const ${tag}_B64="`
    const at = scriptClean.indexOf(marker)
    if (at < 0) continue
    const start = at + marker.length
    const end = scriptClean.indexOf('"', start)
    if (end < 0) continue
    embedded.push(tag)
    scriptClean =
      scriptClean.slice(0, at) +
      `const ${tag}_B64 = ''  /* 已外置：运行时用页面地址加载 */` +
      scriptClean.slice(end + 1)
  }
  if (embedded.length) console.log(`  ${job.name}: 移除外嵌应用 ${embedded.join(', ')}`)

  // 3c. 把用 base64 喂 iframe 的写法，改成指向独立页面
  scriptClean = scriptClean.replace(
    /try\{const bin=atob\(([A-Z][A-Z0-9_]*)_B64\),u=new Uint8Array\(bin\.length\);for\(let i=0;i<bin\.length;i\+\+\)u\[i\]=bin\.charCodeAt\(i\);fr\.srcdoc=new TextDecoder\(\)\.decode\(u\)\}/g,
    `try{fr.src=globalThis.__MA_PAGE_URLS?.mailbox||'mailbox.html'}`
  )

  // 合并 body 的 data URI
  // 注意：信箱的 assets 全是 {s,w,h} 对象（脚本会遍历 Object.keys(A) 给每个挂 _img），
  //       所以 body 里的图也必须包成对象，不能塞字符串进去。
  //       照片墙和时光相册的 assets 是纯字符串，保持字符串。
  const allObjects = Object.keys(assetObj).length > 0 &&
    Object.values(assetObj).every(v => v && typeof v === 'object' && !Array.isArray(v))
  for (const item of list) {
    const uri = item.encoded
      ? `data:${item.mime};charset=utf-8,${item.data}`
      : `data:${item.mime};base64,${item.data}`
    const prev = assetObj[item.key]
    if (prev && typeof prev === 'object' && !Array.isArray(prev)) prev.s = uri
    else if (allObjects) assetObj[item.key] = { s: uri, w: 0, h: 0 }
    else assetObj[item.key] = uri
  }

  // 4. 写 assets.js（不做压缩，压缩交给 python 脚本）
  fs.writeFileSync(
    path.join(dir, 'assets.js'),
    'module.exports = ' + JSON.stringify(assetObj) + '\n',
    'utf8'
  )

  // 5. 写 body.js：数组 join，避免 JSON.stringify 的转义膨胀
  //    资源在生成时就替换成字面量，不 require('./assets') ——
  //    assets.js 是中间产物，产物里不存在，留着 require 会在运行时炸。
  const lines = bodyClean.split('\n').map(l => JSON.stringify(l))
  fs.writeFileSync(
    path.join(dir, 'body.js'),
    `// ${job.title}的结构。图片已内联，不依赖外部模块。
const assets = ${JSON.stringify(assetObj)}
const raw = [
${lines.join(',\n')}
].join('\\n')
module.exports = raw.replace(/%%(b\\d+)%%/g, (m, k) => {
  const v = assets[k]
  return (v && typeof v === 'object' ? v.s : v) || m
})
`,
    'utf8'
  )

  // 6. 写 script.js：资源直接内联成字面量。
  //    iframe 里没有 require，而且这样构建时不需要再打包一份 assets.js，
  //    base64 只会在产物里存一份。
  const inlined = scriptClean.replace(/const A=require\('\.\/assets'\);?/g, 'const A=' + JSON.stringify(assetObj) + ';')
  fs.writeFileSync(
    path.join(dir, 'script.js'),
    `// ${job.title}的交互逻辑（资源已内联）\nmodule.exports = function boot() {\n${inlined}\n}\n`,
    'utf8'
  )

  const sz = f => Math.round(fs.statSync(path.join(dir, f)).size / 1024)
  console.log(`${job.name}: assets ${sz('assets.js')}KB  body ${sz('body.js')}KB  script ${sz('script.js')}KB  style ${sz('part-style.css')}KB`)
}
