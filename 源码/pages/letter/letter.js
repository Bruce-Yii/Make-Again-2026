// 从“回忆”里重读主创的信。读完返回；没有上一页时回到陪伴。
const service = require('../../utils/service')
const back = () => wx.navigateBack({ fail: () => wx.reLaunch({ url: '/pages/chat/chat' }) })
Page({
  data: { first: false, saving: false },
  onLoad(options) { this.setData({ first: options.first === '1' }) },
  continueJourney() { service.markLetterRead(); back() },
  cancelArchive() { this.setData({ saving: false }) },
  archiveLetter() { back() },
  goBack() { back() }
})
