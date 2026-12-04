Page({ goBack() { wx.navigateBack({ fail: () => wx.reLaunch({ url: '/pages/login/login' }) }) } })
