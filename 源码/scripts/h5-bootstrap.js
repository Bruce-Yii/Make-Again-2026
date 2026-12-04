// H5 构建专用：把 wx.request / wx.uploadFile 换成 fetch，让同一个页面代码直接连后端。
// 只在 npm run build:h5 产出的 Make-Again-H5.html 里加载；小程序和本地预览都不受影响。
(() => {
  const wx = window.maNative && window.maNative.wx
  if (!wx) return
  wx.__h5 = true

  const configured = window.__MA_API_BASE__
  if (configured) {
    try { localStorage.setItem('ma_api_base', configured) } catch (_) {}
  }

  const body = data => (data === undefined || data === null ? undefined : typeof data === 'string' ? data : JSON.stringify(data))

  wx.request = options => {
    const controller = typeof AbortController === 'function' ? new AbortController() : null
    const timer = controller && options.timeout ? setTimeout(() => controller.abort(), options.timeout) : null
    fetch(options.url, {
      method: options.method || 'GET',
      headers: Object.assign({}, options.header || {}),
      body: body(options.data),
      signal: controller ? controller.signal : undefined
    })
      .then(async response => {
        const text = await response.text()
        let data = text
        try { data = JSON.parse(text) } catch (_) {}
        options.success && options.success({ statusCode: response.status, data, header: {} })
        options.complete && options.complete({ statusCode: response.status })
      })
      .catch(error => {
        const timeout = error && error.name === 'AbortError'
        const errMsg = 'request:fail ' + (timeout ? 'timeout' : (error && error.message) || 'network')
        options.fail && options.fail({ errMsg })
        options.complete && options.complete({ errMsg })
      })
      .finally(() => { if (timer) clearTimeout(timer) })
  }

  // 选图在 H5 里拿到的是 data URL，转成 Blob 再按 multipart 上传。
  wx.uploadFile = options => {
    fetch(options.filePath)
      .then(response => response.blob())
      .then(blob => {
        const form = new FormData()
        Object.entries(options.formData || {}).forEach(([key, value]) => form.append(key, value))
        // 后端按扩展名判断音频/图片类型，文件名不能随便起
        const ext = (blob.type || '').includes('wav') ? 'wav'
          : (blob.type || '').includes('mpeg') ? 'mp3'
          : (blob.type || '').includes('image/png') ? 'png'
          : (blob.type || '').includes('image') ? 'jpg'
          : 'bin'
        form.append(options.name || 'file', blob, 'upload.' + ext)
        return fetch(options.url, { method: 'POST', headers: Object.assign({}, options.header || {}), body: form })
      })
      .then(async response => {
        options.success && options.success({ statusCode: response.status, data: await response.text() })
        options.complete && options.complete({ statusCode: response.status })
      })
      .catch(error => {
        options.fail && options.fail({ errMsg: 'uploadFile:fail ' + ((error && error.message) || 'network') })
        options.complete && options.complete({ errMsg: 'uploadFile:fail' })
      })
  }

  // 拨号：浏览器里先尝试起系统拨号盘；起不来（桌面浏览器、部分安卓浏览器拦 tel:）
  // 就弹一个可复制的号码卡片兜底，别让人卡在「点了没反应」。
  function showDialFallback(number) {
    if (document.getElementById('ma-dial-tip')) return
    const layer = document.createElement('div')
    layer.id = 'ma-dial-tip'
    layer.style.cssText = 'position:fixed;inset:0;z-index:2147483000;display:flex;align-items:center;justify-content:center;background:rgba(30,24,40,.45);padding:24px;font-family:-apple-system,BlinkMacSystemFont,sans-serif'
    const card = document.createElement('div')
    card.style.cssText = 'width:100%;max-width:300px;background:#fff;border-radius:20px;padding:22px;text-align:center;box-shadow:0 18px 50px rgba(0,0,0,.18)'
    const tip = document.createElement('div')
    tip.style.cssText = 'font-size:14px;color:#6f6579;line-height:1.7'
    tip.textContent = '没能自动打开拨号，请手动拨打'
    const num = document.createElement('div')
    num.style.cssText = 'font-size:22px;letter-spacing:1px;color:#2f2738;margin:14px 0 18px;font-weight:600'
    num.textContent = number
    const row = document.createElement('div')
    row.style.cssText = 'display:flex;gap:10px'
    const copy = document.createElement('button')
    copy.textContent = '复制号码'
    copy.style.cssText = 'flex:1;padding:11px 0;border-radius:999px;border:1px solid #e0d6ec;background:#fff;color:#2f2738;font-size:14px;cursor:pointer'
    const close = document.createElement('button')
    close.textContent = '关闭'
    close.style.cssText = 'flex:1;padding:11px 0;border-radius:999px;border:0;background:#2f2738;color:#fff;font-size:14px;cursor:pointer'
    copy.addEventListener('click', () => {
      const done = () => { copy.textContent = '已复制' }
      try {
        if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(number).then(done, () => done())
        else done()
      } catch (_) { done() }
    })
    close.addEventListener('click', () => layer.remove())
    layer.addEventListener('click', event => { if (event.target === layer) layer.remove() })
    row.appendChild(copy)
    row.appendChild(close)
    card.appendChild(tip)
    card.appendChild(num)
    card.appendChild(row)
    layer.appendChild(card)
    document.body.appendChild(layer)
  }

  wx.makePhoneCall = options => {
    const number = String(options.phoneNumber || '')
    let threw = false
    try { window.location.href = 'tel:' + number } catch (_) { threw = true }
    // 页面切到后台说明拨号盘起来了；1.5 秒后还可见就当它没起来，给兜底卡片
    setTimeout(() => {
      const hidden = document.hidden || document.visibilityState === 'hidden'
      if (!threw && hidden) return
      if (!threw && document.getElementById('ma-dial-tip')) return
      showDialFallback(number)
    }, 1500)
    options.success && options.success({})
    options.complete && options.complete({})
  }

  // 音频播放：预览壳里是假实现（只会 1 秒后回调 onEnded），浏览器里换成真的 <audio>。
  // 录音回放用的是 blob: 地址，只有真播放才有声音。
  wx.createInnerAudioContext = () => {
    const el = new Audio()
    el.preload = 'auto'
    const api = {
      autoplay: false,
      loop: false,
      volume: 1,
      _ended: null,
      _error: null,
      _play: null,
      _pause: null,
      _stop: null,
      get src() { return el.src },
      set src(value) { el.src = value || '' },
      get duration() { return Number.isFinite(el.duration) ? el.duration : 0 },
      get currentTime() { return Number.isFinite(el.currentTime) ? el.currentTime : 0 },
      play() { el.play().catch(() => {}) },
      pause() { el.pause() },
      stop() { try { el.pause(); el.currentTime = 0 } catch (_) {} api._stop && api._stop() },
      seek(position) { try { el.currentTime = Number(position) / 1000 } catch (_) {} },
      destroy() { try { el.pause(); el.src = '' } catch (_) {} },
      onEnded(cb) { api._ended = cb; el.addEventListener('ended', () => cb && cb()) },
      onError(cb) { api._error = cb; el.addEventListener('error', () => cb && cb({ errMsg: 'audio error' })) },
      onPlay(cb) { api._play = cb; el.addEventListener('play', () => cb && cb()) },
      onPause(cb) { api._pause = cb; el.addEventListener('pause', () => cb && cb()) },
      onStop(cb) { api._stop = cb },
      onTimeUpdate(cb) { el.addEventListener('timeupdate', () => cb && cb({ currentTime: el.currentTime })) },
      offEnded() { api._ended = null },
      offError() { api._error = null }
    }
    return api
  }

  // 头像：小程序靠 open-type="chooseAvatar" 走原生，浏览器里改成真正的文件选择器。
  function pickImage() {
    return new Promise((resolve, reject) => {
      const input = document.createElement('input')
      input.type = 'file'
      input.accept = 'image/*'
      input.style.display = 'none'
      input.addEventListener('change', () => {
        const file = input.files && input.files[0]
        document.body.removeChild(input)
        if (!file) { reject(new Error('no file')); return }
        const reader = new FileReader()
        reader.onload = () => resolve(String(reader.result || ''))
        reader.onerror = () => reject(new Error('read failed'))
        reader.readAsDataURL(file)
      })
      document.body.appendChild(input)
      input.click()
    })
  }

  document.addEventListener('click', event => {
    const target = event.target
    const button = target && target.closest ? target.closest('button[open-type="chooseAvatar"]') : null
    if (!button) return
    // 抢在 runtime 之前处理，避免它塞一个固定的占位头像
    event.preventDefault()
    event.stopPropagation()
    pickImage().then(url => {
      const pages = (window.maNative && window.maNative.getCurrentPages && window.maNative.getCurrentPages()) || []
      const page = pages[pages.length - 1]
      if (page && typeof page.chooseAvatar === 'function') page.chooseAvatar({ detail: { avatarUrl: url } })
      else if (page && page.setData) page.setData({ avatar: url })
    }).catch(() => {})
  }, true)
})()

