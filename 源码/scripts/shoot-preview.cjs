// 设计核对用：填入示例数据，截首页、聊天、收藏、我的四屏（390×844，2 倍图）。
// 用法：node scripts/shoot-preview.cjs [输出目录]
const fs = require('node:fs'), path = require('node:path'), os = require('node:os')
const { pathToFileURL } = require('node:url'), { spawn } = require('node:child_process')
const WebSocket = require('ws')
const wait = ms => new Promise(r => setTimeout(r, ms))
const out = path.resolve(process.argv[2] || path.join(__dirname, '../artifacts/ui/design-check'))
fs.mkdirSync(out, { recursive: true })
const chrome = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const browser = spawn(chrome, ['--headless=new', '--disable-gpu', '--no-first-run', '--remote-debugging-port=9431', '--remote-allow-origins=*', '--user-data-dir=' + fs.mkdtempSync(path.join(os.tmpdir(), 'ma-shoot-')), 'about:blank'], { stdio: 'ignore' })
let ws, seq = 0; const pending = new Map()
const cdp = (method, params = {}) => new Promise(resolve => { const id = ++seq; pending.set(id, resolve); ws.send(JSON.stringify({ id, method, params })) })
const js = async expr => (await cdp('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true })).result
;(async () => {
  let tabs; for (;;) { try { tabs = await (await fetch('http://127.0.0.1:9431/json/list')).json(); break } catch (_) { await wait(150) } }
  ws = new WebSocket(tabs.find(t => t.type === 'page').webSocketDebuggerUrl)
  await new Promise(r => ws.on('open', r)); ws.on('message', m => { const d = JSON.parse(m); if (pending.has(d.id)) { pending.get(d.id)(d.result); pending.delete(d.id) } })
  await cdp('Emulation.setDeviceMetricsOverride', { width: 390, height: 900, deviceScaleFactor: 2, mobile: true })
  await cdp('Page.navigate', { url: pathToFileURL(path.resolve(__dirname, '../Make-Again-预览.html')).href }); await wait(2500)
  await js(`(() => { const s = document.getElementById('demoData'); s.value = 'pet'; s.dispatchEvent(new Event('change')) })()`); await wait(1500)
  const shot = async (name, page) => {
    if (page) { await js(`document.querySelector('#tabbar [data-page=${page}]').click()`); await wait(1800) }
    const r = await cdp('Page.captureScreenshot', { format: 'png' }); fs.writeFileSync(path.join(out, name + '.png'), Buffer.from(r.data, 'base64'))
  }
  await shot('1-home'); await shot('2-chat', 'chat'); await shot('3-collection', 'collection'); await shot('4-profile', 'profile')
  console.log('saved to', out); browser.kill(); process.exit(0)
})().catch(e => { console.error(e); browser.kill(); process.exit(1) })
