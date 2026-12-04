const fs = require('node:fs')
const path = require('node:path')
const postcss = require('postcss')
const selectors = require('postcss-selector-parser')
const cssValues = require('postcss-value-parser')

const root = path.resolve(__dirname, '..')
const read = file => fs.readFileSync(path.join(root, file), 'utf8')
const readJson = file => JSON.parse(read(file))
const app = readJson('app.json')
const NATIVE_PAGES = app.pages
const nativeTags = { view: 'div', text: 'span', image: 'img', 'scroll-view': 'div', switch: 'input', 't-button': 'button' }
const nativeUnits = text => text
  .replace(/(-?(?:\d*\.)?\d+)rpx\b/g, (_, size) => `calc(var(--ma-rpx) * ${size})`)
  .replace(/(-?(?:\d*\.)?\d+)v([hw])\b/g, (_, size, axis) => `calc(var(--ma-v${axis}) * ${size})`)
const packaged = name => name.startsWith('tdesign-miniprogram/')
const expandSelfClosing = markup => markup.replace(
  /<([a-z][\w-]*)\b((?:"[^"]*"|'[^']*'|[^"'<>])*?)\/>/gi, '<$1$2></$1>'
)
const serialize = value => JSON.stringify(value).replace(/</g, '\\u003c')

function readStyles(file, imports = new Set([file])) {
  const sheet = postcss.parse(read(file), { from: file })
  sheet.walkAtRules('import', rule => {
    const imported = rule.params.match(/^['"]([^'"]+)['"]$/)
    if (!imported) throw new Error('Unsupported WXSS import in ' + file + ': ' + rule.params)
    const resolved = imported[1].startsWith('/') ? imported[1].slice(1) : path.posix.join(path.posix.dirname(file), imported[1])
    if (imports.has(resolved)) return rule.remove()
    imports.add(resolved)
    rule.replaceWith(...readStyles(resolved, imports).nodes)
  })
  return sheet
}

function scopeStyles(sheet, scope, pageRoot) {
  const keyframes = new Map()
  sheet.walkAtRules('media', rule => {
    if (/^\s*\((?:min|max)-(?:width|height)\s*:/.test(rule.params) && !/prefers-|\band\b|,/.test(rule.params)) {
      rule.name = 'container'
      rule.params = 'ma-phone ' + rule.params
    }
  })
  sheet.walkAtRules(/^(?:-webkit-)?keyframes$/, rule => {
    if (!scope) return
    const name = rule.params
    const scoped = scope + '-' + name
    keyframes.set(name, scoped)
    rule.params = scoped
  })
  const marker = scope ? `[data-ma-scope="${scope}"]` : '[data-ma-global]'
  const filter = selectors().astSync(`:where(${marker})`).first.first
  const transform = selectors(tree => {
    tree.each(selector => {
      let compound = []
      const scopeCompound = () => {
        if (!compound.length) return
        const page = compound.find(node => node.type === 'tag' && node.value === 'page')
        const host = compound.find(node => node.type === 'pseudo' && node.value === ':host')
        if (page) {
          page.replaceWith(selectors().astSync(pageRoot).first.first)
        } else if (host) {
          host.replaceWith(selectors().astSync(`[data-ma-host="${scope}"]`).first.first)
        } else {
          const pseudoElement = compound.find(node => node.type === 'pseudo' && /^::|^:(?:before|after|first-line|first-letter)$/.test(node.value))
          if (pseudoElement) selector.insertBefore(pseudoElement, filter.clone())
          else selector.insertAfter(compound.at(-1), filter.clone())
        }
        compound = []
      }
      for (const node of [...selector.nodes]) {
        if (node.type === 'combinator') scopeCompound()
        else {
          if (node.type === 'tag' && nativeTags[node.value]) node.value = nativeTags[node.value]
          compound.push(node)
        }
      }
      scopeCompound()
    })
  })
  sheet.walkRules(rule => {
    if (rule.parent.type === 'atrule' && /keyframes$/.test(rule.parent.name)) return
    rule.selector = transform.processSync(rule.selector)
  })
  sheet.walkDecls(declaration => {
    declaration.value = nativeUnits(declaration.value)
    if (!/^(?:-webkit-)?animation(?:-name)?$/.test(declaration.prop) || !keyframes.size) return
    const tokens = cssValues(declaration.value)
    for (const token of tokens.nodes) {
      if (token.type === 'word' && keyframes.has(token.value)) token.value = keyframes.get(token.value)
    }
    declaration.value = tokens.toString()
  })
  return sheet.toString()
}

function componentRoutes(owner, declarations = {}) {
  return Object.fromEntries(Object.entries(declarations).map(([tag, location]) => [
    tag,
    packaged(location) || location.startsWith('/')
      ? location.replace(/^\//, '')
      : path.posix.join(path.posix.dirname(owner), location)
  ]))
}

function embeddedAssets() {
  const assets = {}
  const mime = { '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg' }
  for (const file of ['assets/farewell', 'assets/icons', 'assets/paper'].flatMap(dir => fs.readdirSync(path.join(root, dir)).map(name => dir + '/' + name))) {
    const name = file
    const type = mime[path.extname(name)]
    if (type) assets[file] = `data:${type};base64,` + fs.readFileSync(path.join(root, file)).toString('base64')
  }
  return assets
}

function buildNativePages() {
  const styles = [scopeStyles(readStyles('app.wxss'), '', '.ma-phone')]
  const templates = [], config = {}, modules = { 'app.js': read('app.js') }
  const globalComponents = componentRoutes('app', app.usingComponents)
  function add(route, component = false) {
    if (config[route] || packaged(route)) return
    const json = readJson(route + '.json')
    const scope = 'wx' + Object.keys(config).length
    const components = { ...globalComponents, ...componentRoutes(route, json.usingComponents) }
    config[route] = { component, scope, components, disableScroll: !!json.disableScroll }
    styles.push(scopeStyles(readStyles(route + '.wxss'), scope, `[data-route="${route}"]`))
    templates.push(`<template id="native:${route}">${expandSelfClosing(read(route + '.wxml'))}</template>`)
    modules[route + '.js'] = read(route + '.js')
    for (const child of Object.values(components)) add(child, true)
  }

  for (const route of NATIVE_PAGES) add(route)
  for (const file of fs.readdirSync(path.join(root, 'utils')).filter(name => name.endsWith('.js'))) {
    modules['utils/' + file] = read('utils/' + file)
  }
  // 页面目录下的其它模块（信箱/照片墙/时光相册这些从单文件包搬来的页面，
  // 结构和脚本分在 body.js / scriptSource.js / style.js 里）
  // assets.js 不收：它的内容已经内联进 scriptSource.js，
  // 再打一遍会让 base64 在产物里存两份，包体直接翻倍。
  const skip = new Set(['assets.js', 'script.js', '_src.html'])
  for (const route of NATIVE_PAGES) {
    const dir = path.posix.dirname(route)
    if (!fs.existsSync(path.join(root, dir))) continue
    for (const name of fs.readdirSync(path.join(root, dir))) {
      if (!name.endsWith('.js') || skip.has(name)) continue
      const key = dir + '/' + name
      if (modules[key]) continue
      modules[key] = read(key)
    }
  }
  const script = [
    read('node_modules/morphdom/dist/morphdom-umd.min.js'),
    'window.__maNativeSources = ' + serialize(modules) + ';',
    'window.__maNativeAssets = ' + serialize(embeddedAssets()) + ';',
    'window.__maNativeConfig = ' + serialize({ pages: NATIVE_PAGES, definitions: config, tags: nativeTags }) + ';',
    read('scripts/native-preview-runtime.js')
  ].join('\n')
  return { styles: styles.join('\n'), templates: templates.join('\n'), script }
}

module.exports = { buildNativePages, NATIVE_PAGES }
