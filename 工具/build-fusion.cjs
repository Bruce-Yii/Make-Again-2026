// 融合原型：以新项目为主干，吸收旧项目成熟的设计，三个包放到该在的位置
//
// 设计判断（写在这，方便回看）：
//   1. 底部 tab 用旧项目的四栏（首页/聊天/收藏/我的）——新项目已经这样，保留
//   2. 收藏页的洞洞板用新项目的（视觉最成熟），旧项目没有这个
//   3. 首页用旧项目的「此刻 / 一切，都可以慢慢来。」——比新项目更克制
//   4. 三个包接进收藏洞洞板的四件挂件后面，套我们自己的顶栏，不是裸 iframe
//   5. 整页用同一套底色和字体，包里的样式作用域隔离，不污染项目
const fs = require('fs')
const path = require('path')

const ROOT = path.resolve(__dirname, '..')
const NEW = path.join(ROOT, '源码')
const OLD = path.resolve('D:/12412/dsh工作区/projects/make-again-mvp/miniprogram')
const OUT = path.join(ROOT, '本地原型')

// 从新项目搬洞洞板样式
const colCss = fs.readFileSync(path.join(NEW, 'pages/collection/collection.wxss'), 'utf8')
const pegStart = colCss.indexOf('.pegboard-wrap')
const pegEnd = colCss.indexOf('.letter-list')
const pegCss = colCss.slice(pegStart, pegEnd > pegStart ? pegEnd : pegStart + 8000)
const rpx = css => css.replace(/(-?[\d.]+)rpx/g, (m, n) => (parseFloat(n) * 0.5) + 'px')

// 旧项目的空态样式
const oldCol = fs.readFileSync(path.join(OLD, 'pages/collection/collection.wxss'), 'utf8')
const grab = (css, sel, len = 400) => {
  const i = css.indexOf(sel)
  return i >= 0 ? css.slice(i, i + len).split('}')[0] + '}' : ''
}
const emptyCss = ['.empty-state', '.empty-title', '.empty-description']
  .map(s => grab(oldCol, s)).filter(Boolean).join('\n')

const html = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover,user-scalable=no">
<title>Make Again</title>
<style>
/* ===== 基础：新项目的底色和字体 ===== */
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

#content { flex: 1; position: relative; overflow: hidden; }
.page { position: absolute; inset: 0; display: none; flex-direction: column; }
.page.on { display: flex; }

/* ===== 首页：吸收旧项目的克制 ===== */
.home { flex: 1; padding: 62px 30px 20px; }
.home-kicker { display: block; color: #9D95A7; font-size: 12.5px; margin-bottom: 11px; letter-spacing: .1em; }
.home-title { display: block; font-size: 21.5px; font-weight: 500; line-height: 1.6; color: #4F465A; letter-spacing: -.5px; }
.home-entry { margin: 26px 0 30px; }
.home-btn { display: flex; align-items: center; justify-content: center; width: 100%; height: 50px;
  border: 0; border-radius: 999px; background: #665273; color: #fff; font: inherit; font-size: 15px;
  letter-spacing: .04em; cursor: pointer; box-shadow: 0 14px 34px rgba(102,82,115,.26); }
.home-btn:active { transform: scale(.985); }
.home-note { font-size: 11.5px; color: #A49DAC; line-height: 1.9; }

/* ===== 聊天：占位，说明这是项目里的页面 ===== */
.chat-holder { flex: 1; display: flex; flex-direction: column; align-items: center;
  justify-content: center; gap: 12px; padding: 40px; text-align: center; }
.chat-orb { width: 96px; height: 96px; border-radius: 50%;
  background: radial-gradient(circle at 34% 28%, #fff 0 13%, #F1EAFB 25%, #CDBDEF 58%, #9F88D2);
  box-shadow: 0 10px 30px rgba(159,136,210,.4); }
.chat-hint { font-size: 12px; color: #A49DAC; line-height: 1.8; max-width: 250px; }

/* ===== 收藏：洞洞板（新项目原有） ===== */
.board { flex: 1; display: flex; flex-direction: column; padding: 54px 26px 16px; }
.board-head { text-align: center; margin-bottom: 24px; }
.board-kicker { font-size: 11px; letter-spacing: .5em; color: #9993A3; }
.board-title { margin-top: 8px; font-size: 23px; font-weight: 600; letter-spacing: -.02em; }
.board-foot { margin-top: auto; padding-top: 14px; text-align: center; font-size: 11px; color: #A49DAC; letter-spacing: .18em; }
${rpx(pegCss)}

/* ===== 我的：占位 ===== */
.me-holder { flex: 1; display: flex; flex-direction: column; padding: 62px 30px; gap: 14px; }
.me-title { font-size: 21.5px; font-weight: 500; color: #4F465A; }
.me-card { padding: 18px 20px; border-radius: 24px; background: rgba(255,255,255,.72);
  border: 1px solid rgba(255,255,255,.9); box-shadow: 0 10px 28px rgba(80,60,110,.08); }
.me-row { display: flex; justify-content: space-between; font-size: 13.5px; color: #4F465A; }
.me-sub { margin-top: 5px; font-size: 11.5px; color: #A49DAC; }

/* ===== 包页面：套我们自己的顶栏 ===== */
.pkg-top { flex: none; display: flex; align-items: center; gap: 10px;
  padding: 52px 18px 12px; background: rgba(248,250,255,.94);
  backdrop-filter: blur(14px); border-bottom: 1px solid rgba(129,114,143,.10); }
.pkg-back { display: inline-flex; align-items: center; border: 1px solid rgba(129,114,143,.3);
  border-radius: 999px; background: rgba(255,255,255,.6); color: #81728F; font: inherit;
  font-size: 11.5px; line-height: 1.5; padding: 5px 15px 5px 10px; cursor: pointer; }
.pkg-back:active { opacity: .6; }
.pkg-title { font-size: 12.5px; color: #94909B; letter-spacing: .22em; }
.pkg-frame { flex: 1; border: 0; width: 100%; background: #D9D2DF; display: block; }

/* ===== 空态（从旧项目搬） ===== */
${rpx(emptyCss)}

/* ===== 底部 tab（项目原有） ===== */
.tabbar { flex: none; display: flex; height: 56px; padding-bottom: env(safe-area-inset-bottom);
  background: rgba(248,250,255,.96); backdrop-filter: blur(18px);
  border-top: 1px solid rgba(129,114,143,.10); }
.tab { flex: 1; display: flex; flex-direction: column; align-items: center; justify-content: center;
  gap: 3px; border: 0; background: transparent; font: inherit; cursor: pointer; color: #9E98A6; }
.tab.on { color: #665273; }
.tab-icon { width: 21px; height: 21px; }
.tab-icon svg { width: 100%; height: 100%; fill: none; stroke: currentColor; stroke-width: 1.6;
  stroke-linecap: round; stroke-linejoin: round; }
.tab-label { font-size: 10px; }
</style>
</head>
<body>
<div id="app">
  <div id="content">

    <!-- ① 首页 -->
    <div class="page on" id="p-home">
      <div class="home">
        <div class="home-kicker">此刻</div>
        <div class="home-title">一切，都可以慢慢来。</div>
        <div class="home-entry">
          <button class="home-btn" data-goto="chat">写下此刻</button>
        </div>
        <div class="home-note">
          这里对应项目里的首页。<br>
          正式版会显示：今天的关怀卡片、当前旅程、今日小目标、情绪摘要。
        </div>
      </div>
    </div>

    <!-- ② 聊天 -->
    <div class="page" id="p-chat">
      <div class="chat-holder">
        <div class="chat-orb"></div>
        <div class="chat-hint">
          这里对应项目里的陪伴聊天。<br>
          正式版：AI 对话、按住说话、记忆卡片。
        </div>
      </div>
    </div>

    <!-- ③ 收藏（洞洞板） -->
    <div class="page" id="p-board">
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

    <!-- ④ 我的 -->
    <div class="page" id="p-me">
      <div class="me-holder">
        <div class="me-title">我的</div>
        <div class="me-card">
          <div class="me-row"><span>当前旅程</span><span>阿远</span></div>
          <div class="me-sub">在一起两年半 · 已告别</div>
        </div>
        <div class="me-card">
          <div class="me-row"><span>陪伴天数</span><span>3 天</span></div>
          <div class="me-sub">建档 2026.12.02 — 告别 2026.12.04</div>
        </div>
      </div>
    </div>

    <!-- 包：信箱 -->
    <div class="page" id="p-mail">
      <div class="pkg-top"><button class="pkg-back" data-back>‹ 收藏</button><span class="pkg-title">信 箱</span></div>
      <iframe class="pkg-frame" data-src="信箱.html" title="信箱"></iframe>
    </div>

    <!-- 包：照片墙 -->
    <div class="page" id="p-wall">
      <div class="pkg-top"><button class="pkg-back" data-back>‹ 收藏</button><span class="pkg-title">照 片 墙</span></div>
      <iframe class="pkg-frame" data-src="照片墙.html" title="照片墙"></iframe>
    </div>

    <!-- 包：时光相册 -->
    <div class="page" id="p-album">
      <div class="pkg-top"><button class="pkg-back" data-back>‹ 收藏</button><span class="pkg-title">时 光 相 册</span></div>
      <iframe class="pkg-frame" data-src="时光相册.html" title="时光相册"></iframe>
    </div>

    <!-- 物品：沿用项目的空态 -->
    <div class="page" id="p-items">
      <div class="pkg-top"><button class="pkg-back" data-back>‹ 收藏</button><span class="pkg-title">物 品</span></div>
      <div class="empty-state">
        <div class="empty-title">一些物品，装着一段故事</div>
        <div class="empty-description">物品上传与保存将在后续阶段接入。</div>
      </div>
    </div>

  </div>

  <nav class="tabbar">
    <button class="tab on" data-tab="home">
      <span class="tab-icon"><svg viewBox="0 0 24 24"><path d="M4 11 12 4l8 7v8a1 1 0 0 1-1 1h-5v-6h-4v6H5a1 1 0 0 1-1-1z"/></svg></span>
      <span class="tab-label">首页</span>
    </button>
    <button class="tab" data-tab="chat">
      <span class="tab-icon"><svg viewBox="0 0 24 24"><path d="M4 5h16v11H9l-5 4z"/></svg></span>
      <span class="tab-label">聊天</span>
    </button>
    <button class="tab" data-tab="board">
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
const pages = {
  home: 'p-home', chat: 'p-chat', board: 'p-board', me: 'p-me',
  mail: 'p-mail', wall: 'p-wall', album: 'p-album', items: 'p-items'
}
const loaded = {}
const tabOf = { home: 'home', chat: 'chat', board: 'board', me: 'me',
                mail: 'board', wall: 'board', album: 'board', items: 'board' }

function show(name) {
  for (const [k, id] of Object.entries(pages)) {
    document.getElementById(id).classList.toggle('on', k === name)
  }
  // 首次进入才加载，避免一开就下 45MB
  if (!loaded[name]) {
    const frame = document.querySelector('#p-' + name + ' .pkg-frame')
    if (frame && !frame.src) frame.src = frame.dataset.src
    loaded[name] = true
  }
  const tab = tabOf[name]
  document.querySelectorAll('.tab').forEach(t => t.classList.toggle('on', t.dataset.tab === tab))
}

document.querySelectorAll('.peg').forEach(el => {
  el.addEventListener('click', () => show(el.dataset.go))
})
document.querySelectorAll('[data-back]').forEach(el => {
  el.addEventListener('click', () => show('board'))
})
document.querySelectorAll('[data-goto]').forEach(el => {
  el.addEventListener('click', () => show(el.dataset.goto))
})
document.querySelectorAll('.tab').forEach(el => {
  el.addEventListener('click', () => show(el.dataset.tab))
})
</script>
</body>
</html>
`

fs.writeFileSync(path.join(OUT, '融合原型.html'), html, 'utf8')
console.log('融合原型: ' + Math.round(Buffer.byteLength(html)/1024) + 'KB')
