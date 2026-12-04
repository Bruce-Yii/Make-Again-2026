// 把内联好的字体 CSS 塞进四个 HTML，去掉 Google Fonts 的外链
const fs = require('fs')
const path = require('path')

const OUT = path.resolve(__dirname, '../本地原型')
const fontCss = fs.readFileSync(path.join(OUT, 'fonts/fonts.css'), 'utf8')
const inline = `<style>\n${fontCss}\n</style>`

const files = ['信箱.html', '照片墙.html', '时光相册.html', '时光小屋.html']
for (const f of files) {
  const p = path.join(OUT, f)
  if (!fs.existsSync(p)) { console.log(`${f} 不存在，跳过`); continue }
  let html = fs.readFileSync(p, 'utf8')
  const before = Buffer.byteLength(html)

  // 删掉 Google Fonts 的 preconnect 和 link
  html = html.replace(/<link rel="preconnect" href="https:\/\/fonts\.googleapis\.com">/g, '')
  html = html.replace(/<link rel="preconnect" href="https:\/\/fonts\.gstatic\.com"[^>]*>/g, '')
  html = html.replace(/<link href="https:\/\/fonts\.googleapis\.com[^"]*" rel="stylesheet"[^>]*>/g, '')
  html = html.replace(/<link href="https:\/\/fonts\.googleapis\.com[^"]*"[^>]*>/g, '')

  // 在 </head> 前插入内联字体
  if (html.includes('</head>')) {
    html = html.replace('</head>', inline + '\n</head>')
  }

  fs.writeFileSync(p, html, 'utf8')
  const after = Buffer.byteLength(html)
  console.log(`${f}: ${Math.round(before/1024)}KB → ${Math.round(after/1024)}KB`)
}

// 检查还有没有残留外链
console.log('\n=== 残留的 Google Fonts 引用')
for (const f of files) {
  const html = fs.readFileSync(path.join(OUT, f), 'utf8')
  const hits = (html.match(/fonts\.(googleapis|gstatic)\.com/g) || []).length
  console.log(`  ${f}: ${hits} 处`)
}
