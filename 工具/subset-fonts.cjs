// 字体子集化：只保留 HTML 里实际用到的字符所对应的字体分片
const fs = require('fs')
const path = require('path')

const OUT = path.resolve(__dirname, '../本地原型')
const FONTS = path.join(OUT, 'fonts')

// 1. 收集四个 html 里出现的所有字符
const files = ['index.html', '信箱.html', '照片墙.html', '时光相册.html', '时光小屋.html']
const chars = new Set()
for (const f of files) {
  const p = path.join(OUT, f)
  if (!fs.existsSync(p)) continue
  const html = fs.readFileSync(p, 'utf8')
  // 去掉 base64 和 script 内容，只看文本
  const text = html
    .replace(/data:[^)"']{200,}/g, '')
    .replace(/<script[\s\S]*?<\/script>/g, '')
    .replace(/<style[\s\S]*?<\/style>/g, '')
    .replace(/<[^>]+>/g, ' ')
  for (const ch of text) {
    const cp = ch.codePointAt(0)
    if (cp > 0x20 && cp !== 0x7f) chars.add(ch)
  }
}
console.log('HTML 里出现的字符数: ' + chars.size)

// 2. 读 fonts.css，按 unicode-range 决定保留哪些分片
const css = fs.readFileSync(path.join(FONTS, 'fonts.css'), 'utf8')
const blocks = css.split('@font-face').slice(1).map(b => '@font-face' + b.trim())

function rangeCovers(range, ch) {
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

const kept = []
let dropped = 0
for (const block of blocks) {
  const range = (block.match(/unicode-range:\s*([^;]+);/) || [])[1]
  if (!range) { kept.push(block); continue }
  // 这个分片是否覆盖了我们用到的任何一个字符
  let used = false
  for (const ch of chars) {
    if (rangeCovers(range, ch)) { used = true; break }
  }
  if (used) kept.push(block)
  else dropped++
}

const newCss = kept.join('\n')
fs.writeFileSync(path.join(FONTS, 'fonts.css'), newCss, 'utf8')

const before = Math.round(Buffer.byteLength(css) / 1024)
const after = Math.round(Buffer.byteLength(newCss) / 1024)
console.log(`分片: ${blocks.length} → ${kept.length}（丢弃 ${dropped} 个用不到的）`)
console.log(`体积: ${before}KB → ${after}KB`)
