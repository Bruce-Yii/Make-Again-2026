// “我的”：放在底部弹层里。头像昵称可以直接改；陪伴设置、档案库、告别、隐私都在这一张卡里。
const service = require('../../utils/service')
const { showError } = require('../../utils/ui')
Component({
  properties: { stamp: { type: Number, value: 0, observer: 'load' } },
  data: { me: { nickname: '', avatar: '' }, nicknameDraft: '', profile: {}, remote: !!service.remote, version: '' },
  lifetimes: {
    attached() {
      let version = ''
      try { version = wx.getAccountInfoSync().miniProgram.version || '' } catch (_) {}
      this.setData({ version: version || '体验版' })
      this.load()
    }
  },
  methods: {
    async load() {
      try {
        const [me, profile] = await Promise.all([service.getMe(), service.getProfileData()])
        this.setData({ me, nicknameDraft: me.nickname, profile })
      } catch (error) { showError(error) }
    },
    async chooseAvatar(event) {
      const url = event.detail && event.detail.avatarUrl
      if (!url) return
      try { const me = await service.saveMe({ avatarPath: url, nickname: this.data.me.nickname }); this.setData({ me }); this.triggerEvent('changed', me) } catch (error) { showError(error) }
    },
    onNickname(event) { this.setData({ nicknameDraft: (event.detail.value || '').slice(0, 24) }) },
    async saveNickname() {
      const nickname = this.data.nicknameDraft.trim()
      if (!nickname || nickname === this.data.me.nickname) { this.setData({ nicknameDraft: this.data.me.nickname }); return }
      try { const me = await service.saveMe({ nickname }); this.setData({ me }); this.triggerEvent('changed', me); wx.showToast({ title: '以后就这样叫你', icon: 'none' }) } catch (error) { showError(error) }
    },
    toggleCare() {
      const paused = !this.data.profile.carePaused
      service.setCarePaused(paused)
      this.setData({ 'profile.carePaused': paused })
      wx.showToast({ title: paused ? '关怀提醒先停一停' : '关怀提醒打开了', icon: 'none' })
    },
    async toggleFreeModel() {
      const on = !this.data.profile.freeModel
      try {
        await service.setFreeModel(on)
        this.setData({ 'profile.freeModel': on })
        wx.showToast({ title: on ? '已改用免费模型' : '已改回默认模型', icon: 'none' })
      } catch (error) { showError(error) }
    },
    go(event) { const url = event.currentTarget.dataset.url; this.triggerEvent('close'); wx.navigateTo({ url }) },
    farewell() {
      wx.showModal({ title: '告别仪式', content: '准备好了，我们一起好好地说一声再见。之后这段陪伴会收进档案库，你随时可以回来看看。', confirmText: '准备好了', cancelText: '再等等', success: r => { if (r.confirm) { this.triggerEvent('close'); wx.navigateTo({ url: '/pages/farewell/farewell' }) } } })
    },
    help() {
      const lines = [{ label: '全国心理援助热线 400-161-9995', phone: '4001619995' }, { label: '北京心理危机干预中心 010-82951332', phone: '01082951332' }, { label: '紧急情况 拨打 120', phone: '120' }]
      wx.showActionSheet({ itemList: lines.map(l => l.label), success: r => { const l = lines[r.tapIndex]; if (l) wx.makePhoneCall({ phoneNumber: l.phone, fail() {} }) } })
    },
    feedback() {
      const open = draft => wx.showModal({ title: '帮助与反馈', editable: true, content: draft || '', placeholderText: '想说什么都可以，我们会认真看', confirmText: '发送', success: async r => {
        const text = (r.content || '').trim()
        if (!r.confirm || !text) return
        try { await service.sendFeedback(text); wx.showToast({ title: '收到了，谢谢你', icon: 'none' }) } catch (error) { showError(error); open(text) }
      } })
      open('')
    },
    about() {
      wx.showModal({ title: 'Make Again ' + this.data.version, content: '每一次结束，都是新的开始。\nMake Again 是情绪陪伴，不提供心理诊断或治疗。如果你正处在危险中，请联系身边的人或拨打热线。', showCancel: false, confirmText: '知道了' })
    },
    deleteAccount() {
      wx.showModal({ title: '删除账号和全部数据', content: '聊天、档案、照片和信都会被永久删除，无法恢复。确定吗？', confirmText: '永久删除', confirmColor: '#B4566F', success: async r => {
        if (!r.confirm) return
        wx.showLoading({ title: '正在删除', mask: true })
        try { await service.deleteAccount(); wx.hideLoading(); wx.reLaunch({ url: '/pages/login/login' }) } catch (error) { wx.hideLoading(); showError(error) }
      } })
    }
  }
})
