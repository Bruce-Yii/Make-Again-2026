const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { spawn } = require('node:child_process')
const { pathToFileURL } = require('node:url')

const root = path.resolve(__dirname, '..')
const html = path.join(root, 'Make-Again-预览.html')
const copy = path.join(root, 'Make-Again-登录页预览.html')
const output = path.join(root, 'artifacts/preview-shots')
const wait = ms => new Promise(resolve => setTimeout(resolve, ms))
function chromeExecutable() {
  if (process.env.CHROME_PATH) return process.env.CHROME_PATH
  const cache = process.env.PLAYWRIGHT_BROWSERS_PATH || ({
    darwin: path.join(os.homedir(), 'Library/Caches/ms-playwright'),
    win32: path.join(process.env.LOCALAPPDATA || os.homedir(), 'ms-playwright')
  })[process.platform] || path.join(os.homedir(), '.cache/ms-playwright')
  if (fs.existsSync(cache)) {
    const versions = fs.readdirSync(cache).filter(name => /^chromium_headless_shell-\d+$/.test(name))
      .sort((a, b) => Number(b.split('-')[1]) - Number(a.split('-')[1]))
    for (const version of versions) {
      const folder = path.join(cache, version)
      const executable = process.platform === 'win32' ? 'chrome-headless-shell.exe' : 'chrome-headless-shell'
      const match = fs.readdirSync(folder).map(name => path.join(folder, name, executable)).find(file => fs.existsSync(file))
      if (match) return match
    }
  }
  return ({
    darwin: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    win32: 'C:/Program Files/Google/Chrome/Application/chrome.exe'
  })[process.platform] || 'google-chrome'
}

async function verify() {
  assert.deepEqual(fs.readFileSync(html), fs.readFileSync(copy), '两份 HTML 预览应完全一致')
  fs.mkdirSync(output, { recursive: true })
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'make-again-preview-'))
  const chrome = chromeExecutable()
  const args = ['--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check', '--remote-debugging-pipe',
    '--user-data-dir=' + profile, 'about:blank']
  const macHeadlessShell = process.platform === 'darwin' && path.basename(chrome) === 'chrome-headless-shell'
  if (macHeadlessShell) args.unshift('--single-process')
  if (macHeadlessShell || process.getuid?.() === 0) args.unshift('--no-sandbox')
  const browser = spawn(chrome, args, { stdio: ['ignore', 'ignore', 'pipe', 'pipe', 'pipe'], windowsHide: true })
  const exited = new Promise(resolve => browser.once('close', resolve))
  const pending = new Map(), errors = []
  let sessionId, serial = 0, buffer = '', browserLog = '', browserFailure, step = '启动 Chrome'
  browser.stderr.setEncoding('utf8').on('data', text => { browserLog = (browserLog + text).slice(-4000) })
  const failBrowser = error => {
    browserFailure = error
    for (const request of pending.values()) request.reject(error)
  }
  browser.on('error', failBrowser)
  browser.stdio[3].on('error', failBrowser)
  browser.stdio[4].on('error', failBrowser)
  browser.on('exit', (code, signal) => failBrowser(new Error('Chrome 提前退出 (' + (signal || code) + ')\n' + browserLog.trim())))
  browser.stdio[4].setEncoding('utf8').on('data', chunk => {
    buffer += chunk
    let delimiter
    while ((delimiter = buffer.indexOf('\0')) !== -1) {
      const message = JSON.parse(buffer.slice(0, delimiter))
      buffer = buffer.slice(delimiter + 1)
      const { id, method, params } = message
      if (id && pending.has(id)) {
        const request = pending.get(id)
        pending.delete(id)
        if (message.error) request.reject(new Error(message.error.message))
        else request.resolve(message.result)
      }
      if (method === 'Runtime.exceptionThrown') {
        errors.push(params.exceptionDetails.exception?.description || params.exceptionDetails.text)
      }
      if (method === 'Runtime.consoleAPICalled' && ['error', 'assert'].includes(params.type)) {
        errors.push(params.args.map(arg => arg.value ?? arg.description).join(' '))
      }
      if (method === 'Log.entryAdded' && params.entry.level === 'error') errors.push(params.entry.text)
    }
  })

  function cdp(method, params = {}) {
    const id = ++serial
    return new Promise((resolve, reject) => {
      if (browserFailure) return reject(browserFailure)
      const timer = setTimeout(() => { pending.delete(id); reject(new Error('Chrome 协议超时 ' + method + '\n' + browserLog.trim())) }, 10000)
      pending.set(id, {
        resolve(result) { clearTimeout(timer); resolve(result) },
        reject(error) { clearTimeout(timer); reject(error) }
      })
      browser.stdio[3].write(JSON.stringify({ id, method, params, sessionId }) + '\0')
    })
  }

  async function evaluate(fn, ...args) {
    const expression = '(' + fn.toString() + ')(...' + JSON.stringify(args) + ')'
    const result = await cdp('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text)
    return result.result.value
  }

  function noConsoleErrors() {
    assert.equal(errors.length, 0, '浏览器错误\n' + errors.join('\n'))
  }

  async function until(label, fn, ...args) {
    const deadline = Date.now() + 10000
    do {
      noConsoleErrors()
      try {
        const result = await evaluate(fn, ...args)
        if (result) return result
      } catch (error) {
        if (!/Execution context was destroyed|Cannot find context/.test(error.message)) throw error
      }
      await wait(70)
    } while (Date.now() < deadline)
    throw new Error('等待超时 ' + label)
  }

  const route = name => until(name, route => document.querySelector('.ma-native-page:not([hidden])')?.dataset.route === route, name)

  async function visible(selector, content) {
    return until(selector + (content ? '「' + content + '」' : ''), (selector, content) => {
      const node = document.querySelector(selector)
      if (!node || !node.getClientRects().length || node.closest('[hidden]')) return false
      if (content && !node.textContent.trim().includes(content)) return false
      if (getComputedStyle(node).visibility === 'hidden') return false
      return true
    }, selector, content)
  }

  async function click(selector, content) {
    await visible(selector, content)
    await evaluate(selector => document.querySelector(selector).scrollIntoView({ block: 'nearest', inline: 'nearest' }), selector)
    const point = await until('可点击的 ' + selector, selector => {
      const node = document.querySelector(selector)
      if (!node || node.matches(':disabled, [disabled]')) return false
      const ancestors = []
      for (let it = node; it; it = it.parentElement) {
        if (Number(getComputedStyle(it).opacity) < .9) return false
        ancestors.push(it)
      }
      if (ancestors.some(it => it.getAnimations().some(animation =>
        animation.playState === 'running' && animation.effect.getComputedTiming().iterations !== Infinity))) return false
      const { left, right, top, bottom } = node.getBoundingClientRect()
      const x = (left + right) / 2, y = (top + bottom) / 2
      return node.contains(document.elementFromPoint(x, y)) && { x, y }
    }, selector)
    await cdp('Input.dispatchMouseEvent', { type: 'mousePressed', ...point, button: 'left', clickCount: 1 })
    await cdp('Input.dispatchMouseEvent', { type: 'mouseReleased', ...point, button: 'left', clickCount: 1 })
  }

  async function input(selector, text) {
    await click(selector)
    await cdp('Input.insertText', { text })
    await until('输入内容 ' + selector, (selector, text) => document.querySelector(selector)?.value === text, selector, text)
  }

  async function shot(name, selector) {
    step = name
    await visible(selector)
    await until('页面动画完成 ' + selector, selector => {
      const node = document.querySelector(selector)
      return node && !node.getAnimations({ subtree: true }).some(animation =>
        animation.playState === 'running' && animation.effect.getComputedTiming().iterations !== Infinity)
    }, selector)
    const clip = await evaluate(() => {
      const { x, y, width, height } = document.getElementById('phone').getBoundingClientRect()
      return { x: x + scrollX, y: y + scrollY, width, height, scale: 1 }
    })
    assert.equal(clip.width, 375)
    assert.equal(clip.height, 812)
    const image = await cdp('Page.captureScreenshot', { format: 'png', clip, captureBeyondViewport: true })
    fs.writeFileSync(path.join(output, name + '.png'), Buffer.from(image.data, 'base64'))
    noConsoleErrors()
    console.log('PASS ' + name)
  }

  const page = '.ma-native-page:not([hidden])'
  const $ = selector => page + ' ' + selector
  try {
    const { targetInfos } = await cdp('Target.getTargets')
    const targetId = targetInfos.find(target => target.type === 'page').targetId
    ;({ sessionId } = await cdp('Target.attachToTarget', { targetId, flatten: true }))
    await Promise.all(['Page.enable', 'Runtime.enable', 'Log.enable'].map(method => cdp(method)))
    await cdp('Emulation.setDeviceMetricsOverride', { width: 455, height: 905, deviceScaleFactor: 2, mobile: false })
    const navigation = await cdp('Page.navigate', { url: pathToFileURL(html).href })
    assert.ok(!navigation.errorText, navigation.errorText)

    step = '登录页'
    await route('pages/login/login')
    await visible($('.lg-btn'), '微信登录')
    assert.ok(await evaluate(() => getComputedStyle(document.querySelector('.lg-btn')).backgroundImage.includes('linear-gradient')),
      '登录按钮应使用 app.wxss 的胶囊样式')
    await until('原生开屏动画启动', () => {
      const name = document.querySelector('.lg-name')
      return name && getComputedStyle(name).animationName.endsWith('-lg-name') && name.getAnimations().length > 0
    })
    await shot('01-login', page)
    await click($('.lg-btn'), '微信登录')

    step = '你来了'
    await route('pages/onboarding/onboarding')
    await visible($('.ob-line-big'), '你来了')
    await shot('02a-welcome', $('.ob-intro'))
    await click($('.ob-intro .ob-wide'), '嗯，我在')

    step = '引导页创始人信'
    await shot('02-letter-envelope', $('.letter-overlay'))
    await click($('.ml-envelope'))
    await shot('03-letter-opened', $('.letter-paper'))
    await evaluate(() => document.querySelector('.continue-letter').scrollIntoView({ block: 'nearest' }))
    await shot('03b-letter-ready', $('.letter-paper'))
    await click($('.continue-letter'), '我准备好了')

    step = '填写资料'
    await visible($('.ob-sheet .ob-h2'), '让我认识一下你')
    await click($('.ob-avatar'))
    await visible($('.ob-avatar-img'))
    await input($('.ob-sheet input'), '小雨')
    await shot('04-profile', $('.ob-profile'))
    await click($('.ob-profile .ob-wide'), '好了')

    step = '选择失去类型'
    await click($('.ob-choice[data-value="pet"]'), '一只宠物')
    await visible($('.ob-choice[data-value="pet"].is-on'))
    await shot('05-loss', $('.ob-step'))
    await click($('.ob-step .ob-wide'), '下一步')

    step = '一句安慰'
    await visible($('.ob-comfort .ob-line'), '它用很短的一生')
    await shot('05b-comfort', $('.ob-intro'))
    await click($('.ob-intro .ob-wide'), '嗯，谢谢你')

    step = '填写主题'
    await input($('.ob-field-big input'), '豆豆')
    await shot('06-subject', $('.ob-step'))
    await click($('.ob-step .ob-wide'), '下一步')

    step = '三个约定'
    await visible($('.ob-voice'), '豆豆')
    await shot('06b-promise', $('.ob-step'))
    await click($('.ob-step .ob-wide'), '好，我们约定')

    step = '一起呼吸'
    await visible($('.ob-breath-text'), '吸气')
    await shot('06c-breath', $('.ob-step'))
    await click($('.ob-quiet'), '直接开始')

    step = '开始访谈'
    await visible($('.ob-intro .ob-h2'), '豆豆')
    await shot('07-interview-intro', $('.ob-intro'))
    await click($('.ob-intro .ob-wide'), '我准备好了')
    await click($('.ob-controls .ob-side:first-child'), '打字回答')
    const answers = ['豆豆是一只很黏人的小狗。', '它每天傍晚在门口等我。', '下班回家时最想念它。', '我希望慢慢找回散步的习惯。']
    const questions = []
    for (const [index, answer] of answers.entries()) {
      step = '回答第 ' + (index + 1) + ' 个访谈问题'
      const q = await until('未回答的新访谈问题', (selector, previous) => {
        const text = document.querySelector(selector)?.textContent.trim()
        return text && !previous.includes(text) && text
      }, $('.ob-q'), questions)
      questions.push(q)
      if (!index) await evaluate(() => {
        window.previewLightAnimation = document.querySelector('.ob-stage .light-bloom').getAnimations()[0]
      })
      await input($('.ob-textarea'), answer)
      if (!index) assert.ok(await evaluate(() => window.previewLightAnimation &&
        window.previewLightAnimation === document.querySelector('.ob-stage .light-bloom').getAnimations()[0]),
      '填写答案时应保留当前小光动画')
      await shot(String(index + 8).padStart(2, '0') + '-question-' + (index + 1), $('.ob-question'))
      await click($('.ob-send'))
    }

    step = '查看访谈报告'
    await visible($('.ob-paper-title'), '豆豆')
    await visible($('.ob-paper-body'), answers[0])
    await shot('12-report', $('.ob-report'))
    await click($('.ob-report .ob-wide'), '收下这封信')

    step = '以后我都在'
    await visible($('.ob-line-big'), '从今天起')
    await shot('12b-ending', $('.ob-intro'))
    await click($('.ob-intro .ob-wide'), '好')

    step = '陪伴与回忆切换'
    await route('pages/chat/chat')
    await visible($('.tb-seg-item[data-key="chat"].is-on'), '陪伴')
    await visible($('.input-dock'))
    await shot('13-chat', page)
    await click($('.tb-seg-item[data-key="memories"]'), '回忆')
    await visible($('.tb-seg-item[data-key="memories"].is-on'))
    // 建档报告排在最前，主创的信在它后面。
    await visible($('.mp-env[data-id="report"] .mp-env-title'), '我记住的')
    await visible($('.mp-env[data-id="author-letter-v1"] .mp-env-title'), '主创写给你的信')
    await visible($('.mp-empty'), '或写给自己的话')
    assert.ok(await evaluate(() => {
      const chat = window.maNative.getCurrentPages().at(-1)
      const panel = chat.selectComponent('#memories')
      return typeof panel?.load === 'function' && panel.data.inboxCount > 0 && !('summary' in panel.data.inboxShown[0])
    }), 'selectComponent 应返回真实回忆组件实例')
    assert.ok(await evaluate(() => new Promise(resolve => {
      const { wx, getCurrentPages } = window.maNative
      const panel = getCurrentPages().at(-1).selectComponent('#memories')
      wx.createSelectorQuery().in(panel).select('.mp-sheet').boundingClientRect()
        .exec(([rect]) => resolve(rect?.width > 0 && rect?.height > 0))
    })), '选择器查询应能读取组件内的信纸尺寸')
    await shot('14-memories', $('.message-scroll'))
    await click($('.mp-env[data-id="report"]'), '我记住的')
    await visible($('.mp-paper .mp-paper-title'), '我记住的')
    assert.ok(await evaluate(() => document.querySelector('.mp-paper .mp-paper-body')?.textContent.trim().length > 0), '读信弹层应显示这封信的正文')
    await shot('14b-memories-read', page)
    await evaluate(() => window.maNative.getCurrentPages().at(-1).selectComponent('#memories').closeLetter())
    await until('读信弹层关闭', () => !document.querySelector('.mp-paper'))

    step = '打开我的弹层'
    await click($('.tb-avatar'))
    await visible($('.sheet-root.is-open .me-name'))
    assert.equal(await evaluate(() => document.querySelector('.sheet-root.is-open .me-name').value), '小雨')
    await shot('15-me-sheet', page)

    step = '从弹层打开隐私页并返回'
    await click($('.me-row[data-url="/pages/privacy/privacy"]'), '隐私与数据')
    await route('pages/privacy/privacy')
    await shot('16-privacy', page)
    await click($('.tb-round'))
    await route('pages/chat/chat')
    await visible($('.tb-seg-item[data-key="memories"].is-on'))
    await until('我的弹层关闭', () => !document.querySelector('.sheet-root .me-name'))

    step = '跨页读取主创的信'
    await click($('.mp-env[data-id="author-letter-v1"]'), '主创写给你的信')
    await route('pages/letter/letter')
    await shot('17-letter-page', page)
    await evaluate(() => new Promise((resolve, reject) => window.maNative.wx.redirectTo({
      url: '/pages/archive/archive', success: resolve, fail: error => reject(new Error(error.errMsg))
    })))
    await route('pages/archive/archive')
    await visible($('.archive-sub'), '还没有存档')
    await shot('18-archive', page)
    await click($('.tb-round[aria-label="返回"]'))
    await route('pages/chat/chat')

    step = '从我的弹层打开告别仪式'
    await route('pages/chat/chat')
    await click($('.tb-avatar'))
    assert.equal(await evaluate(() => document.querySelectorAll('.sheet-root .me-row[data-url="/pages/profile/edit"], .sheet-root .me-row[data-url="/pages/archive/archive"]').length), 0, '陪伴中不显示档案编辑和档案库')
    await click($('.me-row[data-ma-tap="farewell"]'), '告别仪式')
    await click('.ma-native-modal-actions button:last-child', '准备好了')
    await route('pages/farewell/farewell')
    await visible($('.paper-title'), '在告别之前')
    await shot('20-farewell', page)

    step = '重置预览数据'
    await evaluate(() => localStorage.setItem('keep_on_preview_reset', 'yes'))
    await click('#resetPreview')
    await route('pages/login/login')
    assert.deepEqual(await evaluate(() => Object.keys(localStorage).filter(key => key.startsWith('preview_'))), [])
    assert.equal(await evaluate(() => localStorage.getItem('keep_on_preview_reset')), 'yes')
    await shot('21-reset', page)

    step = '引导里没有跳过'
    await click($('.lg-btn'), '微信登录')
    await route('pages/onboarding/onboarding')
    await visible($('.ob-line-big'), '你来了')
    assert.equal(await evaluate(() => document.querySelectorAll('.tb-action').length), 0, '引导不能跳过')

    step = '中途离开再回来，可以重新开始'
    await click($('.ob-intro .ob-wide'), '嗯，我在')
    await click($('.ml-envelope'))
    await click($('.continue-letter'), '我准备好了')
    await input($('.ob-sheet input'), '小雨')
    await click($('.ob-profile .ob-wide'), '好了')
    await visible($('.ob-voice'), '小雨')
    await click($('.ob-choice[data-value="relative"]'), '一位亲人')
    await click($('.ob-step .ob-wide'), '下一步')
    await click($('.ob-intro .ob-wide'), '嗯，谢谢你')
    await input($('.ob-field-big input'), '外婆')
    await click($('.ob-step .ob-wide'), '下一步')
    await visible($('.ob-voice'), '外婆')
    await evaluate(() => location.reload())
    await route('pages/login/login')
    await click($('.lg-btn'), '微信登录')
    await route('pages/onboarding/onboarding')
    await visible($('.ob-line-big'), '小雨，欢迎回来')
    await shot('23-resume', page)
    await click($('.ob-intro .is-soft'), '重新开始')
    await click('.ma-native-modal-actions button:last-child', '重新开始')
    await visible($('.ob-line-big'), '又见面了')
    await shot('24-returning', page)
    await click($('.ob-intro .ob-wide'), '好')
    await visible($('.ob-h1'), '你在想念谁')
    noConsoleErrors()
    console.log('PASS v2 流程无控制台错误，截图目录 ' + output)
  } catch (error) {
    try {
      const image = await cdp('Page.captureScreenshot', { format: 'png' })
      fs.writeFileSync(path.join(output, 'failure.png'), Buffer.from(image.data, 'base64'))
    } catch (_) {}
    throw new Error('HTML 预览验收失败 · ' + step + '\n' + error.message, { cause: error })
  } finally {
    if (browser.pid && browser.exitCode === null) browser.kill()
    await exited
    fs.rmSync(profile, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 })
  }
}

verify().catch(error => { console.error(error.message); process.exitCode = 1 })
