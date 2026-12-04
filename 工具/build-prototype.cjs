// 原型：Make Again 的「收藏」页 + 三个包作为它的子页
// 带项目自己的底部 tab bar，读起来是一个应用，不是四个散落的文件
const fs = require('fs')
const path = require('path')

const ROOT = path.resolve(__dirname, '..')
const OUT = path.join(ROOT, '本地原型')

// 从项目里搬洞洞板样式
const colCss = fs.readFileSync(path.join(ROOT, '源码/pages/collection/collection.wxss'), 'utf8')
const pegStart = colCss.indexOf('.pegboard-wrap')
const pegEnd = colCss.indexOf('.letter-list')
const pegCss = colCss.slice(pegStart, pegEnd > pegStart ? pegEnd : pegStart + 6000)
const rpx2px = css => css.replace(/(-?[\d.]+)rpx/g, (m, n) => (parseFloat(n) * 0.5) + 'px')

const html = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover,user-scalable=no">
<title>Make Again · 收藏</title>
<style>
* { box-sizing: border-box; -webkit-tap-highlight-color: transparent; }
html, body { margin: 0; height: 100%; overflow: hidden; }
body {
  background: radial-gradient(ellipse 58% 44% at 50% 50%, rgba(188,215,250,.45), transparent 70%),
              radial-gradient(ellipse 52% 40% at 50% 50%, rgba(250,220,234,.4), transparent 70%),
              radial-gradient(ellipse 48% 38% at 50% 50%, rgba(222,201,250,.32), transparent 70%),
              #F8FAFF;
  color: #35333D;
  font-family: -apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei", sans-serif;
  display: flex; align-items: center; justify-content: center;
}
#app { position: relative; width: min(100vw, 430px); height: min(100vh, 900px);
       overflow: hidden; display: flex; flex-direction: column; }
@media (min-width: 500px) { #app { border-radius: 40px; box-shadow: 0 40px 100px rgba(50,30,70,.25); } }

/* 内容区 */
#content { flex: 1; position: relative; overflow: hidden; }

/* ---------- 收藏：洞洞板 ---------- */
.page { position: absolute; inset: 0; display: none; flex-direction: column; }
.page.on { display: flex; }
.board { flex: 1; display: flex; flex-direction: column; padding: 54px 26px 20px; }
.board-head { text-align: center; margin-bottom: 24px; }
.board-kicker { font-size: 11px; letter-spacing: .5em; color: #9993A3; }
.board-title { margin-top: 8px; font-size: 23px; font-weight: 600; letter-spacing: -.02em; }
.board-foot { margin-top: auto; padding-top: 14px; text-align: center; font-size: 11px; color: #A49DAC; letter-spacing: .18em; }

${rpx2px(pegCss)}

/* ---------- 包页面：我们自己的顶栏 + 内容 ---------- */
.pkg-top { flex: none; display: flex; align-items: center; gap: 10px;
  padding: 52px 16px 12px; background: rgba(248,250,255,.94);
  backdrop-filter: blur(14px); border-bottom: 1px solid rgba(129,114,143,.10); }
.pkg-back { border: 0; background: transparent; font: inherit; font-size: 15px; color: #81728F;
  cursor: pointer; padding: 4px 6px 4px 0; }
.pkg-back:active { opacity: .5; }
.pkg-title { font-size: 13px; color: #94909B; letter-spacing: .22em; }
.pkg-frame { flex: 1; border: 0; width: 100%; background: #D9D2DF; display: block; }

/* ---------- 底部 tab bar（项目自己的） ---------- */
.tabbar { flex: none; display: flex; height: 56px; padding-bottom: env(safe-area-inset-bottom);
  background: rgba(248,250,255,.96); backdrop-filter: blur(18px);
  border-top: 1px solid rgba(129,114,143,.10); }
.tab { flex: 1; display: flex; flex-direction: column; align-items: center; justify-content: center;
  gap: 3px; border: 0; background: transparent; font: inherit; cursor: pointer; color: #9E98A6; }
.tab.on { color: #665273; }
.tab-icon { width: 22px; height: 22px; }
.tab-icon svg { width: 100%; height: 100%; fill: none; stroke: currentColor; stroke-width: 1.6;
  stroke-linecap: round; stroke-linejoin: round; }
.tab-label { font-size: 10px; letter-spacing: .04em; }
</style>
</head>
<body>
<div id="app">
  <div id="content">

    <!-- 收藏（洞洞板） -->
    <div class="page on" id="p-board">
      <div class="board">
        <div class="board-head">
          <div class="board-kicker">收 藏</div>
          <div class="board-title">都放在这里了。</div>
        </div>
        <div class="pegboard-wrap">
          <div class="pegboard">
            <div class="peg" data-go="mail">
              <div class="peg-pin"></div>
              <div class="peg-art art-envelope"><div class="ae-body"></div><div class="ae-flap"></div></div>
              <div class="peg-label">信封</div>
            </div>
            <div class="peg" data-go="wall">
              <div class="peg-pin"></div>
              <div class="peg-art art-polaroid"><div class="ap-photo"></div></div>
              <div class="peg-label">拍立得</div>
            </div>
            <div class="peg" data-go="album">
              <div class="peg-pin"></div>
              <div class="peg-art art-orb"><div class="ao-spark"></div></div>
              <div class="peg-label">记忆球</div>
            </div>
            <div class="peg" data-go="items">
              <div class="peg-pin"></div>
              <div class="peg-art art-box"><div class="ab-lid"></div><div class="ab-body"></div><div class="ab-ribbon"></div></div>
              <div class="peg-label">物品</div>
            </div>
          </div>
        </div>
        <div class="board-foot">点一件，打开看看</div>
      </div>
    </div>

    <!-- 信箱 -->
    <div class="page" id="p-mail">
      <div class="pkg-top"><button class="pkg-back" data-back>‹ 收藏</button><span class="pkg-title">信 箱</span></div>
      <iframe class="pkg-frame" data-src="信箱.html" title="信箱"></iframe>
    </div>

    <!-- 照片墙 -->
    <div class="page" id="p-wall">
      <div class="pkg-top"><button class="pkg-back" data-back>‹ 收藏</button><span class="pkg-title">照 片 墙</span></div>
      <iframe class="pkg-frame" data-src="照片墙.html" title="照片墙"></iframe>
    </div>

    <!-- 时光相册 -->
    <div class="page" id="p-album">
      <div class="pkg-top"><button class="pkg-back" data-back>‹ 收藏</button><span class="pkg-title">时 光 相 册</span></div>
      <iframe class="pkg-frame" data-src="时光相册.html" title="时光相册"></iframe>
    </div>

    <!-- 其他 tab 的占位（说明这是整个应用的一角） -->
    <div class="page" id="p-other">
      <div style="flex:1;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:10px;padding:40px;text-align:center">
        <div style="font-size:15px;color:#665273" id="otherTitle">首页</div>
        <div style="font-size:12px;color:#A49DAC;line-height:1.7;max-width:240px">
          这里对应项目里的「首页 / 聊天 / 我的」页面。<br>原型只做收藏这一栏。
        </div>
        <button class="pkg-back" data-back style="margin-top:8px">‹ 回到收藏</button>
      </div>
    </div>

  </div>

  <!-- 底部 tab bar -->
  <nav class="tabbar">
    <button class="tab" data-tab="home">
      <span class="tab-icon"><svg viewBox="0 0 24 24"><path d="M4 11 12 4l8 7v8a1 1 0 0 1-1 1h-5v-6h-4v6H5a1 1 0 0 1-1-1z"/></svg></span>
      <span class="tab-label">首页</span>
    </button>
    <button class="tab" data-tab="chat">
      <span class="tab-icon"><svg viewBox="0 0 24 24"><path d="M4 5h16v11H9l-5 4z"/></svg></span>
      <span class="tab-label">聊天</span>
    </button>
    <button class="tab on" data-tab="collection">
      <span class="tab-icon"><svg viewBox="0 0 24 24"><path d="M4 8h16v12H4z"/><path d="M4 8l8-4 8 4"/><path d="M10 12h4"/></svg></span>
      <span class="tab-label">收藏</span>
    </button>
    <button class="tab" data-tab="me">
      <span class="tab-icon"><svg viewBox="0 0 24 24"><circle cx="12" cy="8" r="4"/><path d="M4 21v-2a8 8 0 0 1 16 0v2"/></svg></span>
      <span class="tab-label">我的</span>
    </button>
  </nav>
</div>

<script>
const pages = { board: 'p-board', mail: 'p-mail', wall: 'p-wall', album: 'p-album', other: 'p-other' }
const loaded = {}

function show(name) {
  for (const [k, id] of Object.entries(pages)) {
    document.getElementById(id).classList.toggle('on', k === name)
  }
  // 首次打开才加载 iframe，避免一进来就下 45MB
  if (name !== 'board' && name !== 'other' && !loaded[name]) {
    const frame = document.querySelector('#p-' + name + ' .pkg-frame')
    if (frame && !frame.src) frame.src = frame.dataset.src
    loaded[name] = true
  }
}

document.querySelectorAll('.peg').forEach(el => {
  el.addEventListener('click', () => {
    const go = el.dataset.go
    if (go === 'items') { show('other'); document.getElementById('otherTitle').textContent = '物品'; return }
    show(go)
  })
})

document.querySelectorAll('[data-back]').forEach(el => {
  el.addEventListener('click', () => { show('board'); setTab('collection') })
})

function setTab(name) {
  document.querySelectorAll('.tab').forEach(t => t.classList.toggle('on', t.dataset.tab === name))
}
document.querySelectorAll('.tab').forEach(el => {
  el.addEventListener('click', () => {
    const t = el.dataset.tab
    setTab(t)
    if (t === 'collection') { show('board'); return }
    show('other')
    document.getElementById('otherTitle').textContent =
      t === 'home' ? '首页' : t === 'chat' ? '聊天' : '我的'
  })
})
</script>
</body>
</html>
`

fs.writeFileSync(path.join(OUT, '原型.html'), html, 'utf8')
console.log('原型: ' + path.join(OUT, '原型.html') + '  ' + Math.round(Buffer.byteLength(html)/1024) + 'KB')
console.log('依赖同目录的: 信箱.html / 照片墙.html / 时光相册.html')
