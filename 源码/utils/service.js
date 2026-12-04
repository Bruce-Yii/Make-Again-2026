// 页面只依赖这一层：小程序和 H5 走后端（remote-service），
// 本地预览和离线演示走本机数据（local-service）。
// 两边函数同名同形；页面统一 await，本地版的同步返回值也能 await。
const { isPreview, isDemo } = require('./config')
module.exports = isPreview() || isDemo() ? require('./local-service') : require('./remote-service')
