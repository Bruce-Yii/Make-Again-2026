// 把三个包拆出的 body / style / script 变成页面可注入的模块
// 页面 JS 里 require 进来，在 onReady 时塞进容器
const fs = require('fs')
const path = require('path')

const ROOT = path.resolve(__dirname, '..')
const PAGES = path.join(ROOT, '源码/pages')

// 把 body 里的 data URI 提出来，避免 JS 字符串太大
function externalize(body) {
  const assets = []
  const html = body.replace(/data:(image\/[a-z+]+);base64,([A-Za-z0-9+/=]{200,})/g, (m, mime, data) => {
    const key = 'a' + assets.length
    assets.push({ key, mime, data })
    return '%%' + key + '%%'
  })
  return { html, assets }
}

for (const name of ['mailbox', 'wall', 'album']) {
  const dir = path.join(PAGES, name)
  if (!fs.existsSync(dir)) { console.log(name + ' 不存在'); continue }

  const body = fs.readFileSync(path.join(dir, 'part-body.html'), 'utf8')
  const script = fs.readFileSync(path.join(dir, 'part-script.js'), 'utf8')
  const { html, assets } = externalize(body)

  // 生成 assets 模块
  const assetJs = 'module.exports = ' + JSON.stringify(
    Object.fromEntries(assets.map(a => [a.key, `data:${a.mime};base64,${a.data}`]))
  ) + '\n'
  fs.writeFileSync(path.join(dir, 'assets.js'), assetJs, 'utf8')

  // 生成 body 模块：把 %%a0%% 换回真实 URI
  const bodyJs = `// ${name} 页面的结构（由单文件包拆出）
const assets = require('./assets')
const raw = ${JSON.stringify(html)}
module.exports = raw.replace(/%%(a\\d+)%%/g, (m, k) => assets[k] || m)
`
  fs.writeFileSync(path.join(dir, 'body.js'), bodyJs, 'utf8')

  // 生成 script 模块：包一层，导出初始化函数
  const scriptJs = `// ${name} 页面的交互逻辑（由单文件包拆出）
// 原始脚本假定 document 里已有对应结构，这里包成函数，挂载后调用。
module.exports = function boot() {
${script}
}
`
  fs.writeFileSync(path.join(dir, 'script.js'), scriptJs, 'utf8')

  console.log(`${name}: assets=${Math.round(assetJs.length/1024)}KB  body=${Math.round(bodyJs.length/1024)}KB  script=${Math.round(scriptJs.length/1024)}KB`)
}
