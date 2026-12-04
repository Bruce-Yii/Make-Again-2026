// 后端地址。正式和体验版都连阿里云；本机联调时在开发者工具控制台执行
// wx.setStorageSync('ma_api_base', 'http://127.0.0.1:8000/api')，清掉这个值就回到正式地址。
// H5 构建下地址优先级：URL ?api= > localStorage(ma_api_base) > window.__MA_API_BASE__ > 正式地址。
const API_BASE = 'https://makeagain.edsionc.top/api'
const OVERRIDE_KEY = 'ma_api_base'

// H5 构建（npm run build:h5）会把 wx.__h5 打开；手机浏览器里没有微信登录，改走账号接口。
function isH5() { return typeof wx !== 'undefined' && !!wx.__h5 }
function envVersion() {
  try { return wx.getAccountInfoSync().miniProgram.envVersion } catch (_) { return 'release' }
}
function h5ApiBase() {
  try {
    const query = new URLSearchParams(location.search).get('api')
    if (query) localStorage.setItem(OVERRIDE_KEY, query)
  } catch (_) {}
  try {
    const saved = localStorage.getItem(OVERRIDE_KEY)
    if (saved && /^https?:\/\//.test(saved)) return saved.replace(/\/$/, '')
  } catch (_) {}
  return (typeof window !== 'undefined' && window.__MA_API_BASE__) || API_BASE
}
function apiBase() {
  if (isH5()) {
    if (typeof window !== 'undefined' && window.__MA_API_OVERRIDE__) return window.__MA_API_OVERRIDE__.replace(/\/$/, '')
    return h5ApiBase()
  }
  if (envVersion() === 'develop') {
    try {
      const override = wx.getStorageSync(OVERRIDE_KEY)
      if (typeof override === 'string' && /^https?:\/\//.test(override)) return override.replace(/\/$/, '')
    } catch (_) {}
  }
  return API_BASE
}

// HTML 预览没有后端，继续用本机数据；小程序和 H5 一律走后端。
function isPreview() { return typeof wx !== 'undefined' && !!wx.__preview }

// 离线演示模式：没有后端（或后端跨域没放行）时，用本机数据把三段流程完整跑给人看。
// 外层壳会往页面里注入 window.__MA_DEMO__；带 ?api= 时则是真后端模式。
function isDemo() {
  if (typeof window !== 'undefined' && window.__MA_DEMO__) return true
  if (typeof localStorage === 'undefined') return false
  try { return localStorage.getItem('ma_demo') === '1' } catch (_) { return false }
}

module.exports = { API_BASE, OVERRIDE_KEY, apiBase, isH5, isPreview, isDemo }
