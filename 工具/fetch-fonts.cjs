// 把三个包依赖的 Google Fonts 下载下来，内联成 base64 塞进 HTML。
// 中文全量字体太大（Noto Serif SC 几十个分片），只按实际用到的字符做子集。
const fs = require('fs')
const path = require('path')
const https = require('https')

const OUT = path.resolve(__dirname, '../本地原型/fonts')
fs.mkdirSync(OUT, { recursive: true })

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36'

function get(url, binary) {
  return new Promise((resolve, reject) => {
    https.get(url, { headers: { 'User-Agent': UA } }, res => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        return get(res.headers.location, binary).then(resolve, reject)
      }
      const chunks = []
      res.on('data', c => chunks.push(c))
      res.on('end', () => {
        const buf = Buffer.concat(chunks)
        resolve(binary ? buf : buf.toString('utf8'))
      })
    }).on('error', reject)
  })
}

// 解析 css，返回 [{url, unicodeRange}]
function parseCss(css) {
  const out = []
  const blocks = css.split('@font-face').slice(1)
  for (const b of blocks) {
    const url = (b.match(/url\((https:[^)]+)\)/) || [])[1]
    const range = (b.match(/unicode-range:\s*([^;]+);/) || [])[1]
    if (url) out.push({ url, range: (range || '').trim() })
  }
  return out
}

// 判断某个字符是否落在 unicode-range 里
function inRange(ch, range) {
  if (!range) return true
  const cp = ch.codePointAt(0)
  for (const part of range.split(',')) {
    const p = part.trim()
    if (!p) continue
    if (p.includes('?')) continue
    const [a, b] = p.replace(/U\+/i, '').split('-')
    const lo = parseInt(a, 16)
    const hi = b ? parseInt(b, 16) : lo
    if (cp >= lo && cp <= hi) return true
  }
  return false
}

;(async () => {
  const jobs = [
    { name: 'LongCang', css: 'https://fonts.googleapis.com/css2?family=Long+Cang&display=swap' },
    { name: 'CormorantGaramond', css: 'https://fonts.googleapis.com/css2?family=Cormorant+Garamond:ital,wght@1,500;1,600&display=swap' }
  ]

  const result = {}

  for (const job of jobs) {
    console.log(`\n=== ${job.name}`)
    const css = await get(job.css, false)
    const faces = parseCss(css)
    console.log(`  分片数: ${faces.length}`)
    const downloaded = []
    for (const f of faces) {
      try {
        const buf = await get(f.url, true)
        downloaded.push({ range: f.range, data: buf.toString('base64'), size: buf.length })
      } catch (e) {
        console.log('  跳过: ' + e.message)
      }
    }
    const total = downloaded.reduce((s, d) => s + d.size, 0)
    console.log(`  已下载 ${downloaded.length} 个分片，共 ${Math.round(total / 1024)}KB`)
    result[job.name] = downloaded
  }

  // 只保留体积小的分片（拉丁字母和标点），中文分片按需
  const keep = {}
  for (const [name, list] of Object.entries(result)) {
    keep[name] = list.filter(d => d.size < 120 * 1024)
    const total = keep[name].reduce((s, d) => s + d.size, 0)
    console.log(`\n${name}: 保留 ${keep[name].length}/${list.length} 个分片，${Math.round(total / 1024)}KB`)
  }

  // 生成 CSS：每个分片一条 @font-face，用 base64 内联
  let css = ''
  for (const [name, list] of Object.entries(keep)) {
    const family = name === 'LongCang' ? 'Long Cang' : 'Cormorant Garamond'
    const style = name === 'CormorantGaramond' ? 'italic' : 'normal'
    for (const d of list) {
      css += `@font-face{font-family:'${family}';font-style:${style};font-weight:${name === 'LongCang' ? 400 : '500 600'};font-display:swap;`
      css += `src:url(data:font/woff2;base64,${d.data}) format('woff2');`
      if (d.range) css += `unicode-range:${d.range};`
      css += `}\n`
    }
  }

  const cssFile = path.join(OUT, 'fonts.css')
  fs.writeFileSync(cssFile, css, 'utf8')
  console.log(`\n已生成 ${cssFile}  ${Math.round(Buffer.byteLength(css) / 1024)}KB`)
})()
