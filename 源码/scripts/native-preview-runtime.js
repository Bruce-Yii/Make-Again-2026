// Run the registered WXML, WXSS and CommonJS definitions inside the preview phone.
(() => {
  const { pages, definitions, tags } = window.__maNativeConfig
  const sources = window.__maNativeSources
  const assets = window.__maNativeAssets
  const phone = document.getElementById('phone')
  const cache = new Map()
  const stack = []
  const expressions = new Map()
  const templateScopes = new WeakMap()
  const previewAudioPath = 'preview-audio://recording'
  const avatar = 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><rect width="100" height="100" fill="#e2d6f4"/><circle cx="50" cy="36" r="17" fill="#fcf8ff"/><path d="M15 94a35 35 0 0 1 70 0" fill="#fcf8ff"/></svg>')
  let activeOwner, toastTimer, loading, mediaPicker

  const current = () => stack.at(-1)
  const getCurrentPages = () => stack.map(entry => entry.page.instance)
  const units = text => String(text)
    .replace(/(-?(?:\d*\.)?\d+)rpx\b/g, (_, size) => 'calc(var(--ma-rpx) * ' + size + ')')
    .replace(/(-?(?:\d*\.)?\d+)v([hw])\b/g, (_, size, axis) => 'calc(var(--ma-v' + axis + ') * ' + size + ')')
  const assetUrl = url => assets[String(url).replace(/^\//, '')] || url
  const copy = value => value === undefined ? value : structuredClone(value)
  const camel = name => name.replace(/-([a-z])/g, (_, letter) => letter.toUpperCase())

  function finish(options, result, ok = true) {
    try { options[ok ? 'success' : 'fail']?.(result) }
    finally { options.complete?.(result) }
  }

  function toast(title, duration = 2600) {
    let node = phone.querySelector('.ma-preview-toast')
    if (!node) {
      node = document.createElement('div')
      node.className = 'ma-preview-toast'
      node.setAttribute('role', 'status')
      phone.append(node)
    }
    node.textContent = title
    clearTimeout(toastTimer)
    toastTimer = setTimeout(() => node.remove(), duration)
    return node
  }

  function sheet(className) {
    const layer = document.createElement('div')
    const box = document.createElement('div')
    layer.className = 'ma-native-sheet-layer'
    box.className = className
    box.setAttribute('role', 'dialog')
    box.setAttribute('aria-modal', 'true')
    layer.append(box)
    phone.append(layer)
    return { layer, box, close: () => layer.remove() }
  }

  function action(container, text, callback, color) {
    const button = document.createElement('button')
    button.type = 'button'
    button.textContent = text
    if (color) button.style.color = color
    button.addEventListener('click', callback)
    container.append(button)
    return button
  }

  function showModal(options) {
    const { box, close } = sheet('ma-native-modal')
    const title = document.createElement('h2')
    title.textContent = options.title || ''
    box.append(title)
    const body = document.createElement(options.editable ? 'textarea' : 'p')
    if (options.editable) {
      body.value = options.content || ''
      body.placeholder = options.placeholderText || ''
    } else body.textContent = options.content || ''
    box.append(body)
    const actions = document.createElement('div')
    actions.className = 'ma-native-modal-actions'
    box.append(actions)
    const done = confirm => {
      close()
      finish(options, { confirm, cancel: !confirm, ...(options.editable ? { content: body.value } : {}) })
    }
    if (options.showCancel !== false) action(actions, options.cancelText || '取消', () => done(false), options.cancelColor)
    const confirm = action(actions, options.confirmText || '确定', () => done(true), options.confirmColor)
    if (options.editable) body.focus()
    else confirm.focus()
  }

  function showActionSheet(options) {
    const { layer, box, close } = sheet('ma-native-actionsheet')
    options.itemList.forEach((text, tapIndex) => action(box, text, () => { close(); finish(options, { tapIndex }) }, options.itemColor))
    const cancel = action(box, '取消', () => { close(); finish(options, { errMsg: 'showActionSheet:fail cancel' }, false) })
    layer.addEventListener('click', event => { if (event.target === layer) cancel.click() })
  }

  function chooseMedia(options) {
    mediaPicker?.remove()
    const chooser = mediaPicker = document.createElement('input')
    chooser.type = 'file'
    chooser.accept = (options.mediaType || ['image', 'video']).map(type => type + '/*').join(',')
    chooser.multiple = options.count !== 1
    chooser.hidden = true
    const done = (result, ok) => { chooser.remove(); if (mediaPicker === chooser) mediaPicker = null; finish(options, result, ok) }
    chooser.addEventListener('cancel', () => done({ errMsg: 'chooseMedia:fail cancel' }, false))
    chooser.addEventListener('change', async () => {
      let tempFiles
      try {
        tempFiles = await Promise.all([...chooser.files].slice(0, options.count || 9).map(file => new Promise((resolve, reject) => {
          const reader = new FileReader()
          reader.onload = () => resolve({ tempFilePath: reader.result, size: file.size, fileType: file.type.split('/')[0] })
          reader.onerror = reject
          reader.readAsDataURL(file)
        })))
      } catch (_) {
        done({ errMsg: 'chooseMedia:fail read' }, false)
        return
      }
      done({ tempFiles, type: tempFiles[0]?.fileType })
    })
    phone.append(chooser)
    chooser.click()
  }

  function previewImage(options) {
    const urls = options.urls || []
    if (!urls.length) return finish(options, { errMsg: 'previewImage:fail no images' }, false)
    const { box, close } = sheet('ma-preview-image')
    let index = Math.max(0, urls.indexOf(options.current))
    const image = document.createElement('img')
    image.alt = '图片预览'
    const show = offset => {
      index = (index + offset + urls.length) % urls.length
      image.src = assetUrl(urls[index])
    }
    action(box, '关闭', close)
    action(box, '‹', () => show(-1)).disabled = urls.length === 1
    box.append(image)
    action(box, '›', () => show(1)).disabled = urls.length === 1
    show(0)
    finish(options, {})
  }

  function recorderStub() {
    let started, timer
    const callbacks = Object.fromEntries(['Start', 'Stop', 'Error', 'InterruptionBegin'].map(name => [name, new Set()]))
    const recorder = {
      start(options) {
        if (started !== undefined) return
        started = performance.now()
        timer = setTimeout(() => recorder.stop(), options.duration || 60000)
        queueMicrotask(() => { if (started !== undefined) callbacks.Start.forEach(callback => callback()) })
      },
      stop() {
        if (started === undefined) return
        const duration = Math.round(performance.now() - started)
        started = undefined
        clearTimeout(timer)
        queueMicrotask(() => callbacks.Stop.forEach(callback => callback({ tempFilePath: previewAudioPath, duration })))
      }
    }
    for (const [name, handlers] of Object.entries(callbacks)) {
      recorder['on' + name] = handler => handlers.add(handler)
      recorder['off' + name] = handler => handlers.delete(handler)
    }
    return recorder
  }

  function audioStub() {
    let timer, onEnded
    const stop = () => clearTimeout(timer)
    return {
      play() { stop(); timer = setTimeout(() => onEnded?.(), 1000) },
      stop, destroy: stop, onEnded(callback) { onEnded = callback }, onError() {}
    }
  }

  function windowInfo() {
    const width = phone.clientWidth, height = phone.clientHeight
    return {
      windowWidth: width, windowHeight: height, screenWidth: width, screenHeight: height,
      pixelRatio: window.devicePixelRatio, statusBarHeight: 20,
      safeArea: { left: 0, top: 20, right: width, bottom: height, width, height: height - 20 }
    }
  }

  function navigate(api, options = {}) {
    setTimeout(() => {
      try { route(api, options.url, options.delta ?? 1) }
      catch (error) {
        if (!(error instanceof NavigationError)) throw error
        finish(options, { errMsg: api + ':fail ' + error.message }, false)
        return
      }
      finish(options, { errMsg: api + ':ok' })
    }, 0)
  }

  const recorder = recorderStub()
  const wx = {
    // H5 构建（window.__maH5）下关掉本地预览数据，改走后端；预览保持原样。
    __preview: !window.__maH5,
    __h5: !!window.__maH5,
    getStorageSync(key) { const saved = localStorage.getItem('preview_' + key); return saved === null ? '' : JSON.parse(saved) },
    setStorageSync(key, value) { localStorage.setItem('preview_' + key, JSON.stringify(value)) },
    removeStorageSync(key) { localStorage.removeItem('preview_' + key) },
    getStorageInfoSync() { return { keys: Object.keys(localStorage).filter(key => key.startsWith('preview_')).map(key => key.slice(8)) } },
    getAccountInfoSync() { return { miniProgram: { envVersion: 'preview', version: 'HTML 预览' } } },
    getWindowInfo: windowInfo,
    getSystemInfoSync: windowInfo,
    getMenuButtonBoundingClientRect() {
      const right = phone.clientWidth - 8
      return { left: right - 87, top: 24, width: 87, height: 32, right, bottom: 56 }
    },
    login: options => queueMicrotask(() => finish(options, { code: 'preview' })),
    showToast: options => toast(options.title, options.duration),
    showLoading(options) { wx.hideLoading(); loading = toast(options.title, 2147483647) },
    hideLoading() { loading?.remove(); loading = null },
    showModal, showActionSheet, chooseMedia, previewImage,
    makePhoneCall(options) { toast('HTML 预览无法拨号'); finish(options, { errMsg: 'makePhoneCall:fail preview' }, false) },
    getRecorderManager: () => recorder,
    authorize: options => queueMicrotask(() => finish(options, {})),
    openSetting: options => finish(options, { authSetting: { 'scope.record': true } }),
    getFileSystemManager: () => ({ saveFile: options => finish(options, { savedFilePath: options.tempFilePath }) }),
    createInnerAudioContext: audioStub,
    nextTick: callback => setTimeout(callback, 0),
    createSelectorQuery: () => selectorQuery(activeOwner || current()?.page),
    navigateTo: options => navigate('navigateTo', options),
    redirectTo: options => navigate('redirectTo', options),
    reLaunch: options => navigate('reLaunch', options),
    navigateBack: options => navigate('navigateBack', options),
    // 小程序里 switchTab 只能跳 tabBar 页。这个项目的 app.json 没配 tabBar，
    // 页面都是普通页，所以这里按 reLaunch 处理：清栈后打开目标页，
    // 语义上最接近「切到另一个主页面」。
    switchTab: options => navigate('reLaunch', options),
    showTabBar() {}, hideTabBar() {},
    hideKeyboard() { document.activeElement?.blur() },
    vibrateShort() {}, vibrateLong() {},
    setNavigationBarTitle(options) { document.title = options.title + ' · Make Again' },
    pageScrollTo(options) { current()?.root.scrollTo({ top: options.scrollTop, behavior: options.duration ? 'smooth' : 'instant' }) }
  }

  function load(request, parent = '') {
    const parts = (request.startsWith('.') ? parent.split('/').slice(0, -1).concat(request.split('/')) : request.split('/'))
    const clean = []
    for (const part of parts) {
      if (part === '..') clean.pop()
      else if (part && part !== '.') clean.push(part)
    }
    const key = clean.join('/').replace(/\.js$/, '') + '.js'
    if (cache.has(key)) return cache.get(key).exports
    if (!sources[key]) throw new Error('预览缺少模块 ' + key)
    const module = { exports: {} }
    cache.set(key, module)
    const register = definition => { module.exports = definition }
    try {
      new Function('module', 'exports', 'require', 'wx', 'Page', 'Component', 'App', 'getApp', 'getCurrentPages',
        sources[key] + '\n//# sourceURL=native-preview/' + key)(
        module, module.exports, name => load(name, key), wx, register, register, register, () => app, getCurrentPages
      )
    } catch (error) {
      cache.delete(key)
      throw error
    }
    if (key === 'utils/service.js') {
      const local = module.exports
      module.exports = {
        ...local,
        // chat.refresh calls .catch() on the native async service. Keep the local implementation.
        getHomeData: async (...args) => local.getHomeData(...args),
        answerQuestion: payload => local.answerQuestion(payload?.audio?.filePath === previewAudioPath
          ? { text: '这是一段预览语音的示例文字。' } : payload)
      }
    }
    return module.exports
  }

  const app = load('app.js')
  const iconPaths = {
    'arrow-up': '<path d="M12 19V5M6 11l6-6 6 6"/>', microphone: '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/>',
    'chevron-right': '<path d="m9 5 7 7-7 7"/>', user: '<circle cx="12" cy="8" r="4"/><path d="M4 21v-2a8 8 0 0 1 16 0v2Z"/>',
    'user-circle': '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="9" r="3"/><path d="M6 19a6 6 0 0 1 12 0"/>',
    'lock-on': '<rect x="5" y="10" width="14" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3m-4 5v2"/>',
    'chat-bubble': '<path d="M4 5h16v11H9l-5 4Z"/>', 'heart': '<path d="M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10Z"/>',
    'notification': '<path d="M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15Z"/><path d="M10 20a2 2 0 0 0 4 0"/>',
    'folder': '<path d="M3 6h7l2 2h9v11H3Z"/>', 'check': '<path d="m5 12 5 5 9-10"/>', 'close': '<path d="M6 6l12 12M18 6 6 18"/>',
    'more': '<circle cx="5" cy="12" r="1.3"/><circle cx="12" cy="12" r="1.3"/><circle cx="19" cy="12" r="1.3"/>',
    'add': '<path d="M12 5v14M5 12h14"/>', 'delete': '<path d="M4 7h16M9 7V4h6v3m-8 0 1 13h8l1-13"/>',
    'call': '<path d="M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a1 1 0 0 1-1 1A16 16 0 0 1 4 5a1 1 0 0 1 1-1Z"/>',
    'bottle': '<path d="M10 2h4v4l2 3v12H8V9l2-3Z"/><path d="M8 13h8"/>', 'edit': '<path d="M4 20h4L19 9l-4-4L4 16Z"/>',
    'chevron-left': '<path d="m15 5-7 7 7 7"/>', 'time': '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>'
  }
  Object.assign(iconPaths, {
    camera: '<path d="M3 7h4l2-3h6l2 3h4v13H3z"/><circle cx="12" cy="13" r="4"/>',
    home: '<path d="m2 11 10-8 10 8M5 10v11h14V10M10 21v-6h4v6"/>',
    star: '<path d="m12 3 2.8 5.8 6.4.9-4.6 4.5 1.1 6.4-5.7-3-5.7 3 1.1-6.4-4.6-4.5 6.4-.9Z"/>',
    image: '<rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8" cy="8" r="1.4"/><path d="m3 17 5-5 4 4 4-6 5 6"/>',
    gift: '<path d="M3 8h18v4H3zM5 12v9h14v-9M12 8v13M12 8c-9 0-7-8-3-4zM12 8c9 0 7-8 3-4z"/>',
    mail: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="m4 7 8 6 8-6"/>',
    'check-circle': '<circle cx="12" cy="12" r="9"/><path d="m7 12 3 3 7-7"/>',
    'chevron-down': '<path d="m6 9 6 6 6-6"/>',
    smile: '<circle cx="12" cy="12" r="9"/><path d="M8.5 14.5a4.5 4.5 0 0 0 7 0M9 9.5h.01M15 9.5h.01"/>',
    keyboard: '<rect x="2" y="5" width="20" height="14" rx="2"/><path d="M6 9h1m4 0h1m4 0h1M6 13h1m4 0h1m4 0h1M8 16h8"/>',
    play: '<path d="m8 5 12 7-12 7Z"/>', pause: '<path d="M9 5v14m6-14v14"/>'
  })

  function expression(source, scope) {
    if (!expressions.has(source)) expressions.set(source, new Function('scope', 'with(scope){return (' + source + ')}'))
    if (!templateScopes.has(scope)) {
      templateScopes.set(scope, new Proxy(scope, {
        has: (_, key) => typeof key === 'string',
        get: (data, key) => Object.hasOwn(data, key) ? data[key] : undefined
      }))
    }
    try { return expressions.get(source)(templateScopes.get(scope)) }
    catch (error) {
      // WXML treats a missing field, including a member of null, as undefined.
      if (error instanceof ReferenceError || error instanceof TypeError) return undefined
      throw error
    }
  }

  function value(source, scope) {
    const exact = source.match(/^\{\{((?:(?!\{\{|\}\})[\s\S])*)\}\}$/)
    return exact ? expression(exact[1], scope) : source.replace(/\{\{([\s\S]*?)\}\}/g, (_, code) => expression(code, scope) ?? '')
  }

  function setPath(data, path, value) {
    const keys = path.replace(/\[(\d+)\]/g, '.$1').split('.')
    let target = data
    for (let i = 0; i < keys.length - 1; i++) {
      const key = keys[i]
      if (target[key] == null) target[key] = /^\d+$/.test(keys[i + 1]) ? [] : {}
      target = target[key]
    }
    target[keys.at(-1)] = value
  }

  function getPath(data, path) {
    return path.replace(/\[(\d+)\]/g, '.$1').split('.').reduce((object, key) => object?.[key], data)
  }

  function call(owner, handler, ...args) {
    const fn = typeof handler === 'function' ? handler : owner.instance[handler]
    if (!fn) return
    const previous = activeOwner
    activeOwner = owner
    try { return fn.apply(owner.instance, args) }
    finally { activeOwner = previous }
  }

  function propertyDefinition(property) {
    const config = typeof property === 'function' ? { type: property } : (property || {})
    const defaults = new Map([[Boolean, false], [String, ''], [Number, 0], [Array, []], [Object, null]])
    return { ...config, value: 'value' in config ? config.value : defaults.get(config.type) ?? null }
  }

  function instanceFor(entry, route, key) {
    const config = definitions[route]
    const definition = load(route + '.js')
    const component = config.component
    const instance = {
      data: copy(definition.data || {}),
      setData(patch, callback) {
        if (!owner.live) return
        updateData(owner, patch)
        if (callback) entry.callbacks.push(() => { if (owner.live) call(owner, callback) })
        schedule(entry)
      },
      selectComponent(selector) {
        const host = [...entry.root.querySelectorAll(selector)].find(node => node.dataset.maOwner === key && node.hasAttribute('data-ma-host'))
        return entry.components.get(host?.dataset.maKey)?.instance || null
      },
      createSelectorQuery: () => selectorQuery(owner)
    }
    const owner = {
      entry, route, key, config, definition, instance, live: true,
      properties: new Map(), incoming: new Map(),
      global: !component || definition.options?.addGlobalClass || definition.options?.styleIsolation === 'apply-shared'
    }
    for (const [name, fn] of Object.entries(component ? definition.methods || {} : definition)) {
      if (name !== 'data') instance[name] = fn
    }
    if (component) {
      instance.properties = {}
      for (const [name, declaration] of Object.entries(definition.properties || {})) {
        const property = propertyDefinition(declaration)
        owner.properties.set(name, property)
        instance.data[name] = instance.properties[name] = copy(property.value)
      }
      instance.triggerEvent = (name, detail = {}, options = {}) => {
        const host = owner.host
        if (owner.live && host) {
          const targets = options.bubbles ? ancestry(host, owner.entry.root) : [host]
          dispatch(owner.entry, targets, name.toLowerCase(), host, { detail })
        }
      }
    } else instance.route = route
    return owner
  }

  function updateData(owner, patch) {
    const { data, properties } = owner.instance
    const updated = Object.keys(patch).map(path => path.replace(/\[(\d+)\]/g, '.$1'))
    const propertyChanges = []
    Object.entries(patch).forEach(([path, val], index) => {
      const keys = updated[index].split('.')
      const name = keys[0]
      const property = owner.properties.get(name)
      const previous = property && (keys.length === 1 ? data[name] : copy(data[name]))
      setPath(data, path, val)
      if (property) {
        properties[name] = data[name]
        if (keys.length > 1 || !Object.is(previous, data[name])) propertyChanges.push([property.observer, data[name], previous, keys])
      }
    })
    for (const [handler, ...args] of propertyChanges) call(owner, handler, ...args)
    for (const [paths, handler] of Object.entries(owner.definition.observers || {})) {
      const fields = paths.split(',').map(path => path.trim().replace(/\[(\d+)\]/g, '.$1'))
      const matches = fields.some(path => {
        if (path === '**') return true
        const field = path.replace(/\.\*\*$/, '')
        return updated.some(changed => field === changed || field.startsWith(changed + '.') ||
          (field !== path && changed.startsWith(field + '.')))
      })
      if (matches) call(owner, handler, ...fields.map(path => path === '**' ? data : getPath(data, path.replace(/\.\*\*$/, ''))))
    }
  }

  function syncProperties(owner, attrs) {
    const patch = {}
    const names = new Map(Object.keys(attrs).map(name => [name.replace(/-/g, '').toLowerCase(), name]))
    for (const [name, property] of owner.properties) {
      const attr = names.get(name.toLowerCase())
      let next = attr === undefined ? property.value : attrs[attr]
      if (attr !== undefined) {
        if (property.type === Boolean && typeof next === 'string') next = next !== 'false'
        if (property.type === String && next != null) next = String(next)
        if (property.type === Number && next != null) next = Number(next)
      }
      const previous = owner.incoming.has(name) ? owner.incoming.get(name) : property.value
      if (!Object.is(next, previous) && (!(next && previous && typeof next === 'object' && typeof previous === 'object') ||
          JSON.stringify(next) !== JSON.stringify(previous))) {
        owner.incoming.set(name, copy(next))
        patch[name] = copy(next)
      }
      if (attr !== undefined && !['id', 'class', 'style'].includes(attr)) delete attrs[attr]
    }
    if (Object.keys(patch).length) updateData(owner, patch)
  }

  const eventPattern = /^(capture-bind|capture-catch|bind|catch):?(.+)$/
  const booleanAttrs = new Set(['disabled', 'hidden', 'checked', 'loading', 'focus'])
  const truthy = value => value !== false && value !== 'false' && value != null
  const runtimeTags = { ...tags, 'movable-view': 'div' }
  const ignored = /^(enhanced|auto-height|show-confirm-bar|adjust-position|cursor-spacing|placeholder-class|selectable|user-select|space)$/

  function applyAttributes(element, attrs, owner) {
    const dataset = {}
    for (const [name, resolved] of Object.entries(attrs)) {
      const binding = name.match(eventPattern)
      if (binding) {
        if (!resolved) continue
        const type = (binding[2] === 'longtap' ? 'longpress' : binding[2])
        const suffix = binding[1].startsWith('capture-') ? 'capture-' : ''
        element.setAttribute('data-ma-' + suffix + type, resolved + (binding[1].includes('catch') ? '|catch' : ''))
      } else if (name.startsWith('data-')) {
        dataset[camel(name.slice(5))] = resolved
        element.setAttribute(name, resolved ?? '')
      } else if (booleanAttrs.has(name)) {
        if (truthy(resolved)) element.setAttribute(name === 'focus' ? 'data-ma-focus' : name, '')
      } else if (name === 'style') {
        element.setAttribute(name, units(resolved ?? ''))
      } else if (name === 'src') {
        if (resolved) element.setAttribute(name, assetUrl(resolved))
      } else if (name === 'type' && element.tagName === 'INPUT' && resolved === 'nickname') {
        element.type = 'text'
        element.autocomplete = 'nickname'
      } else if (name === 'value' && ['INPUT', 'TEXTAREA'].includes(element.tagName)) {
        element.value = resolved ?? ''
        if (element.tagName === 'TEXTAREA') element.textContent = element.value
        else element.setAttribute('value', element.value)
      } else if (name === 'maxlength') {
        if (Number(resolved) > 0) element.setAttribute(name, resolved)
      } else if (name === 'range' && element.tagName === 'PICKER') {
        element.setAttribute('data-ma-range', JSON.stringify(resolved || []))
      } else if (name === 'scroll-into-view') {
        if (resolved) element.setAttribute('data-ma-scroll-target', resolved)
      } else if (!ignored.test(name)) element.setAttribute(name, resolved ?? '')
    }
    element.dataset.maScope = owner.config.scope
    element.dataset.maOwner = owner.key
    if (owner.global) element.setAttribute('data-ma-global', '')
    if (Object.keys(dataset).length) element.dataset.maDataset = JSON.stringify(dataset)
    if (element.tagName === 'BUTTON' && !element.hasAttribute('type')) element.type = 'button'
    if (element.matches('button[open-type="chooseAvatar"]') && !element.hasAttribute('aria-label')) element.setAttribute('aria-label', '选一张头像')
  }

  function renderNode(node, target, scope, owner, key) {
    const nativeTag = node.localName
    if (nativeTag === 'block') return build(node.childNodes, target, scope, owner, key)
    if (nativeTag === 'slot' && owner.slot) {
      const slot = owner.slot
      return build(slot.nodes, target, slot.scope, slot.owner, key + '/slot')
    }
    const route = owner.config.components[nativeTag]
    const packaged = route?.startsWith('tdesign-miniprogram/')
    const element = document.createElement(runtimeTags[nativeTag] || nativeTag)
    const attrs = {}
    for (const attr of node.attributes) {
      if (!attr.name.startsWith('wx:')) attrs[attr.name] = value(attr.value, scope)
    }
    element.dataset.maKey = key
    if (route && !packaged) {
      const entry = owner.entry
      let child = entry.components.get(key)
      if (!child) {
        child = instanceFor(entry, route, key)
        entry.components.set(key, child)
        call(child, child.definition.lifetimes?.created || child.definition.created)
      }
      entry.seen.add(key)
      child.slot = { nodes: node.childNodes, scope, owner }
      syncProperties(child, attrs)
      applyAttributes(element, attrs, owner)
      element.classList.add('ma-component')
      element.dataset.maHost = child.config.scope
      const template = document.getElementById('native:' + route)
      build(template.content.childNodes, element, child.instance.data, child, key)
    } else {
      applyAttributes(element, attrs, owner)
      if (nativeTag === 't-icon') {
        const size = units(attrs.size || '28rpx')
        element.classList.add('ma-td-icon')
        element.style.width = element.style.height = size
        element.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true">' + (iconPaths[attrs.name] || '') + '</svg>'
      } else if (element.tagName !== 'TEXTAREA') build(node.childNodes, element, scope, owner, key)
      if (nativeTag === 't-button') element.classList.add('ma-td-button')
      if (nativeTag === 'switch') {
        element.type = 'checkbox'
        element.setAttribute('role', 'switch')
        element.style.accentColor = attrs.color || 'var(--ma-ink)'
      }
      if (nativeTag === 'scroll-view') {
        if ('scroll-x' in attrs && truthy(attrs['scroll-x'])) element.classList.add('ma-scroll-x')
        if ('scroll-y' in attrs && truthy(attrs['scroll-y'])) element.classList.add('ma-scroll-y')
        if (!truthy(attrs['show-scrollbar'] ?? true)) element.classList.add('ma-hide-scrollbar')
      }
      if (nativeTag === 'image' && attrs.mode) element.classList.add('ma-image-' + attrs.mode.toLowerCase())
      if (nativeTag === 'text' && [...node.childNodes].some(child => child.nodeType === Node.TEXT_NODE && child.textContent.includes('\\n'))) {
        element.setAttribute('data-ma-text-lines', '')
      }
      if (nativeTag === 'textarea' && 'auto-height' in attrs && truthy(attrs['auto-height'])) element.setAttribute('data-ma-auto-height', '')
      if (nativeTag === 'image') element.alt = attrs.alt || ''
    }
    target.append(element)
  }

  function build(nodes, target, scope, owner, prefix) {
    let matched = false
    Array.from(nodes).forEach((node, index) => {
      if (node.nodeType === Node.TEXT_NODE) {
        const result = value(node.textContent, scope)
        if (result != null && result !== '') target.append(document.createTextNode(String(result).replace(/\\n/g, '\n')))
        return
      }
      if (node.nodeType !== Node.ELEMENT_NODE) return
      const key = prefix + '/' + index
      const condition = node.getAttribute('wx:if')
      const alternate = node.getAttribute('wx:elif')
      const otherwise = node.hasAttribute('wx:else')
      const loop = node.getAttribute('wx:for')
      if (condition !== null || (alternate === null && !otherwise)) matched = false
      if ((alternate !== null || otherwise) && matched) return
      if (loop === null) {
        if ((condition !== null || alternate !== null) && !value(condition ?? alternate, scope)) return
        renderNode(node, target, scope, owner, key)
        if (condition !== null || alternate !== null || otherwise) matched = true
        return
      }
      const items = value(loop, scope) || []
      const itemName = node.getAttribute('wx:for-item') || 'item'
      const indexName = node.getAttribute('wx:for-index') || 'index'
      const keyName = node.getAttribute('wx:key')
      const seen = new Map()
      ;(Array.isArray(items) ? items : Object.values(items)).forEach((item, i) => {
        const childScope = { ...scope, [itemName]: item, [indexName]: i }
        if ((condition !== null || alternate !== null) && !value(condition ?? alternate, childScope)) return
        const identity = keyName === '*this' ? item : item?.[keyName] ?? i
        const itemKey = JSON.stringify(identity) ?? String(i)
        const count = seen.get(itemKey) || 0
        seen.set(itemKey, count + 1)
        renderNode(node, target, childScope, owner, key + '/' + encodeURIComponent(itemKey) + '/' + count)
        if (condition !== null || alternate !== null || otherwise) matched = true
      })
    })
  }

  function schedule(entry) {
    if (entry.queued || entry.disposed) return
    entry.queued = true
    queueMicrotask(() => {
      entry.queued = false
      if (!entry.disposed) render(entry)
    })
  }

  function detach(owner) {
    owner.live = false
    if (owner.host) call(owner, owner.definition.lifetimes?.detached || owner.definition.detached)
  }

  const lastScrollTarget = new WeakMap()
  function render(entry) {
    const { root, page } = entry
    const next = root.cloneNode(false)
    const template = document.getElementById('native:' + page.route)
    const callbacks = entry.callbacks.splice(0)
    entry.seen.clear()
    build(template.content.childNodes, next, page.instance.data, page, page.key)
    window.morphdom(root, next, {
      getNodeKey: node => node.nodeType === Node.ELEMENT_NODE ? node.dataset.maKey : undefined,
      onBeforeElUpdated: (from, to) => !from.isEqualNode(to)
    })
    for (const host of root.querySelectorAll('[data-ma-host]')) {
      const child = entry.components.get(host.dataset.maKey)
      if (child.host) continue
      child.host = host
      call(child, child.definition.lifetimes?.attached || child.definition.attached)
    }
    for (const [key, child] of [...entry.components].reverse()) {
      if (!entry.seen.has(key)) { detach(child); entry.components.delete(key) }
    }
    if (!root.hidden) {
      for (const element of root.querySelectorAll('[data-ma-focus]')) {
        if (!entry.focused.has(element)) { entry.focused.add(element); element.focus({ preventScroll: true }) }
      }
      for (const element of root.querySelectorAll('[data-ma-scroll-target]')) {
        const id = element.dataset.maScrollTarget
        if (lastScrollTarget.get(element) === id) continue
        const destination = element.querySelector('#' + CSS.escape(id))
        if (!destination) continue
        lastScrollTarget.set(element, id)
        const offset = destination.getBoundingClientRect().top - element.getBoundingClientRect().top
        element.scrollTo({ top: element.scrollTop + offset, behavior: element.hasAttribute('scroll-with-animation') ? 'smooth' : 'instant' })
      }
    }
    callbacks.forEach(callback => callback())
  }

  function selectorQuery(owner) {
    const operations = []
    let selection, all
    const query = {
      in(instance) {
        const entry = owner?.entry || current()
        owner = [entry?.page, ...(entry?.components.values() || [])].find(candidate => candidate?.instance === instance) || owner
        return query
      },
      select(selector) { selection = selector; all = false; return query },
      selectAll(selector) { selection = selector; all = true; return query },
      selectViewport() { selection = null; all = false; return query },
      boundingClientRect(callback) { return add(['rect', 'size', 'id', 'dataset'], callback) },
      scrollOffset(callback) { return add(['scrollOffset', 'id', 'dataset'], callback) },
      fields(fields, callback) { return add(Object.keys(fields).filter(key => fields[key]), callback) },
      exec(callback) {
        queueMicrotask(() => {
          const results = operations.splice(0).map(operation => operation())
          callback?.(results)
        })
      }
    }
    function add(fields, callback) {
      const selector = selection, multiple = all
      operations.push(() => {
        const root = owner?.entry.root
        const matches = !root ? [] : selector === null ? [root] : [...root.querySelectorAll(selector)].filter(node => node.dataset.maOwner === owner.key)
        const measure = element => {
          const result = {}
          const bounds = element.getBoundingClientRect()
          const frame = phone.getBoundingClientRect()
          if (fields.includes('rect')) {
            result.left = bounds.left - frame.left
            result.right = bounds.right - frame.left
            result.top = bounds.top - frame.top
            result.bottom = bounds.bottom - frame.top
          }
          if (fields.includes('size')) { result.width = bounds.width; result.height = bounds.height }
          if (fields.includes('id')) result.id = element.id
          if (fields.includes('dataset')) result.dataset = JSON.parse(element.dataset.maDataset || '{}')
          if (fields.includes('scrollOffset')) { result.scrollLeft = element.scrollLeft; result.scrollTop = element.scrollTop }
          if (fields.includes('node')) result.node = element
          return result
        }
        const result = multiple ? matches.map(measure) : matches[0] ? measure(matches[0]) : null
        callback?.(result)
        return result
      })
      return query
    }
    return query
  }

  function ancestry(start, root) {
    const elements = []
    for (let element = start; element && element !== root; element = element.parentElement) elements.push(element)
    return elements
  }

  const targetInfo = element => ({
    id: element?.id || '',
    dataset: JSON.parse(element?.dataset?.maDataset || '{}')
  })

  function dispatch(entry, elements, type, target, extra = {}) {
    const invoke = (element, capture) => {
      const spec = element.getAttribute('data-ma-' + (capture ? 'capture-' : '') + type)
      if (!spec || element.hasAttribute('disabled')) return false
      const [handler, modifier] = spec.split('|')
      const key = element.dataset.maOwner
      const owner = key === entry.page.key ? entry.page : entry.components.get(key)
      if (owner?.live) call(owner, handler, {
        type, target: targetInfo(target), currentTarget: targetInfo(element),
        detail: {}, touches: [], changedTouches: [], timeStamp: Date.now(), ...extra
      })
      return modifier === 'catch'
    }
    return elements.slice().reverse().some(element => invoke(element, true)) ||
      elements.some(element => invoke(element, false))
  }

  function wire(entry) {
    const { root } = entry
    const options = { signal: entry.events.signal }
    const trigger = (target, type, extra) => dispatch(entry, ancestry(target, root), type, target, extra)
    const bound = (target, type) => target.closest('[data-ma-' + type + '], [data-ma-capture-' + type + ']')
    let gesture, longFired
    const clearGesture = () => { clearTimeout(gesture?.timer); gesture = null }
    entry.events.signal.addEventListener('abort', clearGesture)
    root.addEventListener('click', event => {
      if (longFired) { longFired = false; return }
      const { target } = event
      if (target.closest('[disabled]')) return
      const chooser = target.closest('button[open-type="chooseAvatar"]')
      if (chooser) trigger(chooser, 'chooseavatar', { detail: { avatarUrl: avatar } })
      const picker = target.closest('picker[data-ma-range]')
      if (picker) {
        const options = JSON.parse(picker.dataset.maRange)
        const key = picker.getAttribute('range-key')
        showActionSheet({
          itemList: options.map(option => key ? option[key] : option),
          success: ({ tapIndex }) => trigger(picker, 'change', { detail: { value: tapIndex } })
        })
      }
      trigger(target, 'tap', { detail: { x: event.clientX, y: event.clientY } })
    }, options)

    const touch = event => ({ clientX: event.clientX, clientY: event.clientY, pageX: event.pageX, pageY: event.pageY })
    root.addEventListener('pointerdown', event => {
      const { target, pointerId } = event
      if (target.closest('[disabled]')) return
      clearGesture()
      longFired = false
      const start = bound(target, 'touchstart')
      const hold = bound(target, 'longpress')
      gesture = { target, pointerId, elements: ancestry(target, root) }
      if (start) { event.preventDefault(); trigger(target, 'touchstart', { touches: [touch(event)] }) }
      if (hold) gesture.timer = setTimeout(() => {
        longFired = true
        trigger(target, 'longpress', { touches: [touch(event)] })
      }, 350)
    }, options)
    document.addEventListener('pointermove', event => {
      if (gesture?.pointerId !== event.pointerId) return
      if (dispatch(entry, gesture.elements, 'touchmove', gesture.target, { touches: [touch(event)] })) event.preventDefault()
    }, options)
    for (const [pointer, type] of [['pointerup', 'touchend'], ['pointercancel', 'touchcancel']]) {
      document.addEventListener(pointer, event => {
        if (gesture?.pointerId !== event.pointerId) return
        const { target, elements } = gesture
        clearGesture()
        dispatch(entry, elements, type, target, { changedTouches: [touch(event)] })
      }, options)
    }
    root.addEventListener('contextmenu', event => {
      if (bound(event.target, 'touchstart') || bound(event.target, 'longpress')) event.preventDefault()
    }, options)

    for (const [domType, type] of [['input', 'input'], ['focusin', 'focus'], ['focusout', 'blur'], ['change', 'change']]) {
      root.addEventListener(domType, event => {
        const { target } = event
        trigger(target, type, { detail: { value: target.type === 'checkbox' ? target.checked : target.value, cursor: target.selectionEnd } })
      }, options)
    }
    root.addEventListener('keydown', event => {
      if (event.key === 'Enter' && !event.isComposing && event.target.matches('input') && bound(event.target, 'confirm')) {
        event.preventDefault()
        trigger(event.target, 'confirm', { detail: { value: event.target.value } })
      }
    }, options)
    for (const type of ['animationend', 'transitionend']) {
      root.addEventListener(type, event => trigger(event.target, type, {
        detail: { animationName: event.animationName?.replace(/^wx\d+-/, ''), propertyName: event.propertyName }
      }), options)
    }
  }

  class NavigationError extends Error {}
  function parseUrl(url) {
    const [path, search = ''] = String(url).replace(/^\//, '').split(/\?(.*)/s)
    if (!pages.includes(path)) throw new NavigationError('未注册页面 ' + path)
    return { path, query: Object.fromEntries(new URLSearchParams(search)) }
  }

  function mount({ path, query }) {
    const root = document.createElement('div')
    root.className = 'ma-native-page'
    root.dataset.route = path
    if (definitions[path].disableScroll) root.setAttribute('data-disable-scroll', '')
    const entry = { root, components: new Map(), seen: new Set(), callbacks: [], focused: new WeakSet(), events: new AbortController() }
    entry.page = instanceFor(entry, path, 'page')
    stack.push(entry)
    phone.append(root)
    wire(entry)
    call(entry.page, 'onLoad', query)
    show(entry)
    call(entry.page, 'onReady')
  }

  function show(entry) {
    entry.root.hidden = false
    call(entry.page, 'onShow')
    for (const child of entry.components.values()) call(child, child.definition.pageLifetimes?.show)
    render(entry)
  }

  function hide(entry) {
    if (!entry) return
    call(entry.page, 'onHide')
    for (const child of entry.components.values()) call(child, child.definition.pageLifetimes?.hide)
    entry.root.hidden = true
  }

  function unload(entry) {
    entry.disposed = true
    entry.page.live = false
    call(entry.page, 'onUnload')
    for (const child of [...entry.components.values()].reverse()) detach(child)
    entry.events.abort()
    entry.root.remove()
  }

  function route(api, url, delta = 1) {
    const destination = api === 'navigateBack' ? null : parseUrl(url)
    if (!destination && stack.length < 2) throw new NavigationError('没有上一页')
    hide(current())
    if (api === 'navigateBack') {
      const count = Math.min(stack.length - 1, Math.max(1, Math.trunc(Number(delta)) || 1))
      for (let i = 0; i < count; i++) unload(stack.pop())
      show(current())
      return
    }
    if (api === 'reLaunch') while (stack.length) unload(stack.pop())
    if (api === 'redirectTo' && stack.length) unload(stack.pop())
    mount(destination)
  }

  document.getElementById('resetPreview')?.addEventListener('click', () => {
    for (const key of Object.keys(localStorage)) {
      if (key.startsWith('preview_')) localStorage.removeItem(key)
    }
    location.reload()
  })
  app.onLaunch?.()
  app.onShow?.()
  route('reLaunch', '/pages/login/login')
  window.maNative = { wx, getCurrentPages }
})()
