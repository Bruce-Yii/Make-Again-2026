// 把小程序上传成体验版（微信官方 miniprogram-ci）。
// 用法：node scripts/upload-trial.cjs "版本说明"
// 需要：微信公众平台「开发管理 → 开发设置 → 小程序代码上传」生成的上传密钥，放在 ~/.secrets/<AppID>.upload.key（不进仓库），
// 或用环境变量 WX_UPLOAD_KEY 指定路径。AppID 读自 project.config.json。
const ci = require('miniprogram-ci')
const path = require('node:path')
const os = require('node:os')
const pkg = require('../package.json')
const appid = require('../project.config.json').appid
const keyPath = process.env.WX_UPLOAD_KEY || path.join(os.homedir(), '.secrets', appid + '.upload.key')

;(async () => {
  const project = new ci.Project({
    appid, type: 'miniProgram', projectPath: path.resolve(__dirname, '..'), privateKeyPath: keyPath,
    ignores: ['node_modules/**/*', 'backend/**/*', 'tests/**/*', 'scripts/**/*', 'docs/**/*', 'artifacts/**/*', '*.html',
      // v2 起不再注册的旧页面和旧开屏资源，不进包。
      'pages/home/**/*', 'pages/collection/**/*', 'pages/profile/profile.*', 'pages/login/brand-strokes.js', 'assets/fonts/**/*', 'assets/tab-*', '_ruoxi/**/*']
  })
  // 先把 node_modules 里的小程序组件（TDesign）构建到 miniprogram_npm，相当于开发者工具里的“构建 npm”。
  const warnings = await ci.packNpm(project, { reporter: () => {} })
  if (warnings && warnings.length) console.log('构建 npm 提示：', warnings.length, '条')
  const version = pkg.version + '.' + new Date().toISOString().slice(0, 16).replace(/[-:T]/g, '')
  const result = await ci.upload({
    project, version, desc: process.argv[2] || '体验版', robot: 1,
    setting: { es6: true, es7: true, enhance: true, minify: true, autoPrefixWXSS: true },
    onProgressUpdate: () => {}
  })
  console.log('上传成功：版本', version, JSON.stringify(result.subPackageInfo || []))
})().catch(error => { console.error('上传失败：', error.message || error); process.exit(1) })
