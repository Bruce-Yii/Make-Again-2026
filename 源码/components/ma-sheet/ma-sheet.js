// 底部弹层：打开时先挂载再加 is-open 触发动画；关闭时等动画结束再卸载。
Component({
  options: { multipleSlots: false },
  properties: {
    show: { type: Boolean, value: false, observer: 'toggle' },
    tall: { type: Boolean, value: false },
    dismissible: { type: Boolean, value: true }
  },
  data: { rendered: false, visible: false },
  methods: {
    toggle(show) {
      clearTimeout(this._timer)
      if (show) {
        this.setData({ rendered: true })
        this._timer = setTimeout(() => this.setData({ visible: true }), 30)
      } else {
        this.setData({ visible: false })
        this._timer = setTimeout(() => this.setData({ rendered: false }), 380)
      }
    },
    onScrim() { if (this.data.dismissible) this.triggerEvent('close') },
    noop() {}
  },
  lifetimes: { detached() { clearTimeout(this._timer) } }
})
