const { AUTHOR_LETTER } = require('../../utils/constants')

// 主创的信：写实的牛皮纸信封。动画一次走完（约 1.9 秒），之后切到可滚动的信纸。
const OPEN_MS = 1900
Component({
  properties: { first: Boolean, saving: Boolean },
  data: { letter: AUTHOR_LETTER, opening: false, reading: false, closing: false },
  lifetimes: { detached() { this.clearTimers() } },
  pageLifetimes: {
    hide() { this._hidden = true; this.clearTimers() },
    show() {
      if (!this._hidden) return
      this._hidden = false
      if (this.data.closing) { this.setData({ closing: false }); this.triggerEvent('cancel') }
      if (this.data.opening && !this.data.reading) this.setData({ reading: true })
    }
  },
  methods: {
    clearTimers() { clearTimeout(this._readTimer); clearTimeout(this._closeTimer) },
    openLetter() {
      if (this.data.opening) return
      try { wx.vibrateShort({ type: 'light' }) } catch (_) {}
      this.setData({ opening: true })
      this._readTimer = setTimeout(() => this.setData({ reading: true }), OPEN_MS)
    },
    begin() { if (!this.data.saving && !this.data.closing) this.triggerEvent('begin') },
    archive() {
      this.setData({ closing: true })
      this._closeTimer = setTimeout(() => this.triggerEvent('archive'), 500)
    },
    resetClosing() { clearTimeout(this._closeTimer); this.setData({ closing: false }) },
    goBack() { this.triggerEvent('back') },
    preventTouchMove() {}
  }
})
