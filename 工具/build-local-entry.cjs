// 把四个单文件应用串成一个本地可走的完整流程
// 信箱 → 照片墙 → 时光相册 → 时光小屋
// 每个都是独立 html，这里只做一个入口页把它们连起来，方便本地试
const fs = require('fs')
const path = require('path')

const dir = process.argv[2]
const entry = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<title>Make Again · 本地试装</title>
<style>
  * { box-sizing: border-box; -webkit-tap-highlight-color: transparent; }
  html, body { margin: 0; height: 100%; background: #D9D2DF;
    font-family: -apple-system, "PingFang SC", "Noto Sans SC", system-ui, sans-serif;
    color: #4A3D58; }
  body { display: flex; align-items: center; justify-content: center; }
  #app { position: relative; width: min(100vw, 430px); height: min(100vh, 900px);
    overflow: hidden; background: radial-gradient(130% 75% at 50% 20%, #F6F2F5, #E7E0EA);
    display: flex; flex-direction: column; }
  @media (min-width: 500px) { #app { border-radius: 40px; box-shadow: 0 40px 100px rgba(50,30,70,.3); } }
  .head { padding: 34px 26px 18px; text-align: center; }
  .brand { font: italic 500 22px "Cormorant Garamond", Georgia, serif; color: #9A8EA6; }
  .brand small { font: 600 8px -apple-system, sans-serif; letter-spacing: .4em; margin-left: 5px;
    vertical-align: 2px; font-style: normal; }
  .tip { margin-top: 8px; font-size: 11px; letter-spacing: .3em; color: #9A8EA6; opacity: .8; }
  .list { flex: 1; overflow-y: auto; padding: 8px 22px 30px; display: grid; gap: 14px; }
  .item { display: flex; align-items: center; gap: 14px; padding: 18px 20px; border-radius: 22px;
    background: rgba(255,255,255,.72); border: 1px solid rgba(255,255,255,.9);
    box-shadow: 0 12px 30px rgba(80,60,110,.10); cursor: pointer;
    transition: transform .18s cubic-bezier(.2,.8,.2,1), box-shadow .18s; text-decoration: none; color: inherit; }
  .item:active { transform: scale(.97); box-shadow: 0 6px 16px rgba(80,60,110,.14); }
  .ico { width: 46px; height: 46px; flex: none; border-radius: 14px; display: grid; place-items: center;
    font-size: 22px; background: linear-gradient(160deg, #EDE4F6, #D9C9EE); }
  .body { flex: 1; min-width: 0; }
  .name { font-size: 16px; font-weight: 600; }
  .desc { margin-top: 3px; font-size: 12px; color: #9A8EA6; line-height: 1.5; }
  .size { font-size: 10px; color: #B6AAC2; margin-top: 4px; letter-spacing: .04em; }
  .foot { padding: 0 26px 22px; font-size: 10px; color: #B6AAC2; text-align: center; letter-spacing: .06em; }
</style>
</head>
<body>
  <div id="app">
    <div class="head">
      <div class="brand">Make Again <small>LOCAL</small></div>
      <div class="tip">本地试装 · 四个单文件</div>
    </div>
    <div class="list">
      <a class="item" href="信箱.html">
        <div class="ico">✉️</div>
        <div class="body">
          <div class="name">信箱</div>
          <div class="desc">开门 → 翻信 → 撕封条 → 回信 → 盖火漆投邮筒</div>
          <div class="size">1.74 MB · 6 canvas</div>
        </div>
      </a>
      <a class="item" href="照片墙.html">
        <div class="ico">🖼️</div>
        <div class="body">
          <div class="name">照片墙</div>
          <div class="desc">贴照片 / 挂物件 / 票根 / 收纳盒，内嵌信箱</div>
          <div class="size">4.77 MB · 60 img</div>
        </div>
      </a>
      <a class="item" href="时光相册.html">
        <div class="ico">📚</div>
        <div class="body">
          <div class="name">时光相册</div>
          <div class="desc">书架 7 本书 · 翻书 · 追思馆点蜡烛</div>
          <div class="size">16.22 MB</div>
        </div>
      </a>
      <a class="item" href="时光小屋.html">
        <div class="ico">🏠</div>
        <div class="body">
          <div class="name">时光小屋</div>
          <div class="desc">拍立得 / 打字机 / 老物件 / 树洞 · 带 Three.js</div>
          <div class="size">16.82 MB · 3D</div>
        </div>
      </a>
    </div>
    <div class="foot">双击打开 · 数据存浏览器本地</div>
  </div>
</body>
</html>
`
fs.writeFileSync(path.join(dir, 'index.html'), entry, 'utf8')
console.log('入口页已生成: ' + path.join(dir, 'index.html'))
