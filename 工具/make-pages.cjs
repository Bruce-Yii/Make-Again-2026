// 生成三个包的页面文件（wxml / wxss / json / js）
// 它们注册进 app.json，作为收藏页洞洞板挂件的落地页。
const fs = require('fs')
const path = require('path')

const ROOT = path.resolve(__dirname, '..')
const PAGES = path.join(ROOT, '源码/pages')

const JOBS = [
  { name: 'mailbox', title: '信箱', kicker: '信 箱', from: '信封' },
  { name: 'wall', title: '照片墙', kicker: '照 片 墙', from: '拍立得' },
  { name: 'album', title: '时光相册', kicker: '时 光 相 册', from: '记忆球' }
]

for (const job of JOBS) {
  const dir = path.join(PAGES, job.name)

  // ---- json ----
  fs.writeFileSync(path.join(dir, job.name + '.json'), JSON.stringify({
    navigationStyle: 'custom',
    navigationBarTitleText: job.title,
    disableScroll: true
  }, null, 2) + '\n', 'utf8')

  // ---- wxml：一个容器，运行时把结构注入 ----
  fs.writeFileSync(path.join(dir, job.name + '.wxml'), `<view class="pkg">
  <view class="pkg-top">
    <view class="pkg-back" bindtap="back">‹ 收藏</view>
    <text class="pkg-kicker">${job.kicker}</text>
  </view>
  <view class="pkg-host" data-pkg="${job.name}"></view>
</view>
`, 'utf8')

  // ---- wxss：只留容器样式。包自己的样式走 iframe 里的 <style> ----
  fs.writeFileSync(path.join(dir, job.name + '.wxss'), `/* ${job.title}：项目页面外壳。包自己的样式在 iframe 内部，不会外泄。 */
.pkg { position: absolute; inset: 0; display: flex; flex-direction: column;
  background: radial-gradient(ellipse 58% 44% at 50% 50%, rgba(188,215,250,.45), transparent 70%),
              radial-gradient(ellipse 52% 40% at 50% 50%, rgba(250,220,234,.4), transparent 70%),
              radial-gradient(ellipse 48% 38% at 50% 50%, rgba(222,201,250,.32), transparent 70%),
              #F8FAFF; }
.pkg-top { flex: none; display: flex; align-items: center; gap: 20rpx;
  padding: 100rpx 36rpx 24rpx; }
.pkg-back { display: inline-flex; align-items: center; padding: 10rpx 30rpx 10rpx 20rpx;
  border: 1rpx solid rgba(129,114,143,.3); border-radius: 999rpx;
  background: rgba(255,255,255,.6); color: #81728F; font-size: 23rpx; line-height: 1.5; }
.pkg-back:active { opacity: .55; }
.pkg-kicker { font-size: 23rpx; color: #94909B; letter-spacing: .44rpx; }
.pkg-host { flex: 1; position: relative; overflow: hidden; }
`, 'utf8')

  // ---- style.js / scriptSource.js：给 iframe 用 ----
  // 注意：scriptSource 里已经把 assets 内联进去了（iframe 里没有 require），
  //       所以页面的 js 只 require 它，不要再 require assets，
  //       否则同样的 base64 会在产物里存两份，体积翻倍。
  const pkgCss = fs.readFileSync(path.join(dir, 'part-style.css'), 'utf8')
  fs.writeFileSync(path.join(dir, 'style.js'),
    '// 包自己的样式，注入 iframe 的 <style>\nmodule.exports = ' + JSON.stringify(pkgCss) + '\n', 'utf8')

  // 直接从原始 html 取脚本，不依赖中间产物 script.js（可能已被清理）
  const srcHtml = fs.readFileSync(path.join(dir, '_src.html'), 'utf8')
  const scripts = [...srcHtml.matchAll(/<script>([\s\S]*?)<\/script>/g)]
  let inner = scripts.length ? scripts[scripts.length - 1][1] : ''

  // 去掉 body 里内嵌的其它应用（整份 html 的 base64）
  for (const tag of ['MAILBOX', 'WALL', 'ALBUM']) {
    const marker = `const ${tag}_B64="`
    const at = inner.indexOf(marker)
    if (at < 0) continue
    const start = at + marker.length
    const end = inner.indexOf('"', start)
    if (end < 0) continue
    inner = inner.slice(0, at) + `const ${tag}_B64=''` + inner.slice(end + 1)
  }

  // 资源从 assets.js 取（压缩后的版本），替换掉脚本里的 const A=...
  // 但资源已经写在 body 末尾的 window.__MA_ASSETS__ 里了，
  // 这里不再重复内联，让脚本直接引用它，避免同一份 base64 存两份。
  const at = inner.indexOf('const A=')
  if (at >= 0) {
    let depth = 0, i = at + 'const A='.length, end = -1
    for (; i < inner.length; i++) {
      const ch = inner[i]
      if (ch === '{') depth++
      else if (ch === '}') { depth--; if (depth === 0) { end = i + 1; break } }
    }
    if (end > 0) inner = inner.slice(0, at) + 'const A=window.__MA_ASSETS__||{};' + inner.slice(end)
  }

  fs.writeFileSync(path.join(dir, 'scriptSource.js'),
    '// 包自己的脚本源码，注入 iframe 执行（资源已内联）\nmodule.exports = ' + JSON.stringify(inner) + '\n', 'utf8')

  // script.js 和 assets.js 都只是中间产物，产物里不需要：
  // 页面运行时只读 scriptSource.js，留着会让同一份 base64 存多份。
  fs.rmSync(path.join(dir, 'script.js'), { force: true })
  fs.rmSync(path.join(dir, 'assets.js'), { force: true })

  // ---- js ----
  // 这三个页面装的是独立的单文件应用（自带 canvas、动画、localStorage）。
  // 直接往 DOM 里 innerHTML 注入会和项目自己的渲染运行时打架：
  // 运行时的点击事件靠 data-ma-* 属性委托，注入的节点没有这些属性，
  // 里面的 bindtap 一律失效。所以用一个 iframe 承载，各跑各的。
  // iframe 里的脚本拿不到 require，所以这里在「外层」把三样东西拼成
  // 一个完整的 HTML 字符串，一次性 document.write 进去。
  fs.writeFileSync(path.join(dir, job.name + '.js'), `// ${job.title}：收藏页「${job.from}」挂件的落地页
//
// 内容来自原来的单文件应用，用 iframe 承载：
// 它有独立的 document、独立的 window，不会和项目的渲染运行时互相干扰。
const body = require('./body')
const style = require('./style')
const scriptSource = require('./scriptSource')

Page({
  data: {},

  onReady() { this.mount() },

  back() {
    wx.navigateBack({ fail: () => wx.reLaunch({ url: '/pages/chat/chat' }) })
  },

  mount() {
    if (typeof document === 'undefined') return
    const host = document.querySelector('[data-pkg="${job.name}"]')
    if (!host) return

    const frame = document.createElement('iframe')
    frame.setAttribute('title', '${job.title}')
    frame.style.cssText = 'width:100%;height:100%;border:0;display:block;background:#D9D2DF'

    // body 里的图是 %%b0%% 这类占位，资源和脚本共用同一份 assets，
    // 由 scriptSource 在最前面声明。这里把 body 拼在脚本之后执行，
    // 占位替换交给包自己的脚本（它启动时会把 %%bN%% 换成真实图）。
    const html = [
      '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">',
      '<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover,user-scalable=no">',
      '<style>', style, '</style></head><body>',
      body,
      '<script>', scriptSource, '<\\/script>',
      '</body></html>'
    ].join('')

    host.innerHTML = ''
    host.appendChild(frame)
    const doc = frame.contentWindow.document
    doc.open()
    doc.write(html)
    doc.close()
    this._frame = frame
  },

  onUnload() {
    // 包里有动画循环和 canvas，切走时必须把 iframe 从文档里摘掉，
    // 否则它会在后台继续跑。三个包同时活着会吃掉大量内存，
    // 表现是后打开的那个静默失败（navigateTo 没有报错但页面不出现）。
    const host = document.querySelector('[data-pkg="${job.name}"]')
    if (host) host.innerHTML = ''
    this._frame = null
  }
})
`, 'utf8')

  console.log(`${job.name}: 页面文件已生成`)
}
