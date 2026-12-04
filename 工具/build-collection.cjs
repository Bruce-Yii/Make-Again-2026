// 把三个包接进「收藏」的洞洞板，做成一个完整可走的原型
// 洞洞板四件：信封 → 信箱 / 物品 → 老物件 / 拍立得 → 照片墙 / 记忆球 → 时光相册
const fs = require('fs')
const path = require('path')

const ROOT = path.resolve(__dirname, '..')
const OUT = path.join(ROOT, '本地原型')

// 从当前项目里抓洞洞板的样式和结构
const css = fs.readFileSync(path.join(ROOT, '源码/pages/collection/collection.wxss'), 'utf8')
const i = css.indexOf('.pegboard-wrap')
const j = css.indexOf('.letter-list')
const pegCss = css.slice(i, j > i ? j : i + 6000)

// 洞洞板的 HTML 结构（从 wxml 转成标准 HTML，去掉 wx: 指令）
const boardHtml = `
<div class="board-page" id="board">
  <div class="board-head">
    <div class="board-kicker">收 藏</div>
    <div class="board-title">都放在这里了。</div>
  </div>
  <div class="pegboard-wrap">
    <div class="pegboard">
      <div class="peg" data-target="mailbox">
        <div class="peg-pin"></div>
        <div class="peg-art art-envelope"><div class="ae-body"></div><div class="ae-flap"></div></div>
        <div class="peg-label">信封</div>
      </div>
      <div class="peg" data-target="wall">
        <div class="peg-pin"></div>
        <div class="peg-art art-polaroid"><div class="ap-photo"></div></div>
        <div class="peg-label">拍立得</div>
      </div>
      <div class="peg" data-target="album">
        <div class="peg-pin"></div>
        <div class="peg-art art-orb"><div class="ao-spark"></div></div>
        <div class="peg-label">记忆球</div>
      </div>
      <div class="peg" data-target="items">
        <div class="peg-pin"></div>
        <div class="peg-art art-box"><div class="ab-lid"></div><div class="ab-body"></div><div class="ab-ribbon"></div></div>
        <div class="peg-label">物品</div>
      </div>
    </div>
  </div>
  <div class="board-foot">点一件，打开看看</div>
</div>
`

const page = `<!doctype html>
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

  /* 洞洞板页面 */
  .board-page { flex: 1; display: flex; flex-direction: column; padding: 52px 26px 30px; }
  .board-head { text-align: center; margin-bottom: 26px; }
  .board-kicker { font-size: 11px; letter-spacing: .5em; color: #9993A3; }
  .board-title { margin-top: 8px; font-size: 23px; font-weight: 600; color: #35333D; letter-spacing: -.02em; }
  .board-foot { margin-top: auto; padding-top: 18px; text-align: center; font-size: 11px; color: #A49DAC; letter-spacing: .18em; }

  /* 从项目里搬过来的洞洞板样式（rpx 换成 px，1rpx = 0.5px @375） */
  .pegboard-wrap { margin-top: 6px; }
  .pegboard { position: relative; display: flex; flex-wrap: wrap; align-content: flex-start;
    min-height: 390px; padding: 15px 12px 35px; border-radius: 18px; border: 1px solid #B9946844;
    background-image: radial-gradient(circle, rgba(122,88,52,.30) 1.1px, transparent 1.5px),
                      radial-gradient(circle, rgba(255,238,214,.5) .7px, transparent 1px),
                      repeating-linear-gradient(96deg, rgba(133,97,58,.10) 0 2.5px, transparent 2.5px 10.5px),
                      repeating-linear-gradient(84deg, rgba(255,232,200,.12) 0 2px, transparent 2px 13px),
                      linear-gradient(155deg,#E3BF8F 0%,#D6B07C 42%,#C9A06D 100%);
    background-size: 13.5px 13.5px, 9.5px 9.5px, auto, auto, auto;
    box-shadow: inset 0 1.5px 7px #7A5A3366, inset 0 0 0 1.5px #F6E7CB, 0 8px 22px #8F7BA22E; }
  .peg { display: flex; flex-direction: column; align-items: center; width: 44%; cursor: pointer; }
  .peg:nth-child(1) { margin: 4px 0 0 4px; }
  .peg:nth-child(1) .peg-art { transform: rotate(-6deg); }
  .peg:nth-child(2) { margin: 32px 0 0 21px; }
  .peg:nth-child(2) .peg-art { transform: rotate(4deg); }
  .peg:nth-child(3) { margin: 33px 0 0 24px; }
  .peg:nth-child(3) .peg-art { transform: rotate(-3deg); }
  .peg:nth-child(4) { margin: 22px 2px 0 12px; }
  .peg:nth-child(4) .peg-art { transform: rotate(7deg); }
  .peg-pin { width: 11px; height: 11px; border-radius: 50%; margin-bottom: 9px;
    background: radial-gradient(circle at 34% 30%, #FFFFFF, #C9BCD8 58%, #9C8AAF);
    box-shadow: 0 2px 4px #6B4E2E77, inset 0 -1px 1.5px #8F7BA266; }
  .peg:active .peg-pin { transform: scale(.85); }
  .peg-art { position: relative; transition: transform .18s ease; }
  .peg:active .peg-art { transform: scale(.93) !important; }
  .peg-label { margin-top: 10px; font-size: 11.5px; color: #6E5233; letter-spacing: 2px; text-shadow: 0 1px 1px #F6E7CB; }

  /* 信封 */
  .art-envelope { width: 79px; height: 56px; filter: drop-shadow(0 5px 8px #81728F33); }
  .ae-body { position: absolute; inset: 0; border-radius: 6px; background: linear-gradient(150deg,#E7DFEF,#C4B4D4 60%,#B3A1C6); border: 1px solid #FFFFFFAA; }
  .ae-flap { position: absolute; left: 0; right: 0; top: 0; height: 58%; border-radius: 6px 6px 0 0; background: linear-gradient(165deg,#D3C6E2,#B5A3C9); clip-path: polygon(0 0, 100% 0, 50% 100%); box-shadow: inset 0 -3px 5px #81728F22; }
  /* 物品盒 */
  .art-box { width: 64px; height: 61px; filter: drop-shadow(0 5px 8px #81728F33); }
  .ab-lid { position: absolute; left: 3px; right: 3px; top: 0; height: 15px; border-radius: 5px 5px 2px 2px; background: linear-gradient(160deg,#E4D6C0,#C9B291); border: 1px solid #FFFFFF88; }
  .ab-body { position: absolute; left: 7px; right: 7px; top: 13px; bottom: 0; border-radius: 3px 3px 6px 6px; background: linear-gradient(165deg,#D8C4A6,#BFA47E); }
  .ab-ribbon { position: absolute; left: 50%; top: 13px; bottom: 0; width: 9px; margin-left: -4.5px; background: linear-gradient(180deg,#B6A0D6,#9A80C2); opacity: .9; }
  /* 拍立得 */
  .art-polaroid { width: 62px; height: 74px; border-radius: 4px; background: #FBF8F3; padding: 5px 5px 16px; filter: drop-shadow(0 5px 8px #81728F33); border: 1px solid #E6DED0; }
  .ap-photo { width: 100%; height: 100%; border-radius: 2px; background: linear-gradient(160deg,#BFD6EE,#9FB1C8 60%,#8FA3BD); }
  /* 记忆球 */
  .art-orb { width: 64px; height: 64px; border-radius: 50%;
    background: radial-gradient(circle at 34% 28%, #fff 0 13%, #F1EAFB 25%, #CDBDEF 58%, #9F88D2);
    box-shadow: 0 6px 16px #9F88D255, inset 0 -4px 10px #7A5FA855; }
  .ao-spark { position: absolute; left: 24%; top: 18%; width: 30%; height: 17%; border-radius: 50%; background: rgba(255,255,255,.85); transform: rotate(-18deg); }
</style>
</head>
<body>
<div id="app">
${boardHtml}
</div>
<script>
  // 点挂件 → 打开对应页面。用一个覆盖层承载，返回时回到洞洞板。
  const MAP = {
    mailbox: { name: '信箱', src: '信箱.html' },
    wall: { name: '拍立得', src: '照片墙.html' },
    album: { name: '记忆球', src: '时光相册.html' },
    items: { name: '物品', src: '时光小屋.html' }
  }
  const app = document.getElementById('app')
  const board = document.getElementById('board')

  let layer = null
  function open(key) {
    const item = MAP[key]
    if (!item) return
    if (!layer) {
      layer = document.createElement('div')
      layer.style.cssText = 'position:absolute;inset:0;z-index:50;background:#F8FAFF;display:flex;flex-direction:column'
      layer.innerHTML = '<div style="flex:none;display:flex;align-items:center;gap:8px;padding:14px 16px;' +
        'background:rgba(248,250,255,.92);backdrop-filter:blur(12px);border-bottom:1px solid rgba(129,114,143,.12)">' +
        '<button id="backBtn" style="border:0;background:transparent;font:inherit;font-size:15px;color:#81728F;cursor:pointer;padding:4px 8px">‹ 洞洞板</button>' +
        '<span id="layerTitle" style="font-size:13px;color:#94909B;letter-spacing:.2em"></span></div>' +
        '<iframe id="layerFrame" style="flex:1;border:0;width:100%;background:#D9D2DF"></iframe>'
      app.appendChild(layer)
      layer.querySelector('#backBtn').addEventListener('click', close)
    }
    layer.querySelector('#layerTitle').textContent = item.name
    layer.querySelector('#layerFrame').src = item.src
  }
  function close() {
    if (!layer) return
    layer.querySelector('#layerFrame').src = 'about:blank'
    layer.remove()
    layer = null
  }

  document.querySelectorAll('.peg').forEach(el => {
    el.addEventListener('click', () => open(el.dataset.target))
  })
</script>
</body>
</html>
`

fs.writeFileSync(path.join(OUT, '收藏.html'), page, 'utf8')
console.log('收藏.html 已生成')
console.log('  信封 → 信箱.html')
console.log('  拍立得 → 照片墙.html')
console.log('  记忆球 → 时光相册.html')
console.log('  物品 → 时光小屋.html')
