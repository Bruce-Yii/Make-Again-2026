// 把上游构建产物同步进 public/，保证只有一份真源：
//   源码/Make-Again-H5.html  →  h5-qmuse/src/assets/make-again.html
//
// 放 public/ 而不是 src/assets/ 的原因：
//   6MB 的 HTML 如果用 `?raw` 内联进主 chunk，产物体积会触发平台的移动安全扫描拒绝，
//   发布单显示 DEPLOYED 但静态资源 404，线上永远是旧版本。
//   public/ 下的文件原样拷贝，页面运行时 fetch 取，主 chunk 保持 400KB 级别。
//
// 判断依据是「内容是否相同」，不是修改时间。
// 曾经用 mtime 判断：副本一旦比源文件新（checkout、拷贝、解压都会刷新 mtime），
// 就会跳过同步，哪怕内容已经变了。结果改了源文件也同步不过来，
// qmuse import 一直报「源码没有变化」，线上永远是旧版本。
import { copyFileSync, existsSync, mkdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createHash } from 'node:crypto'

const here = dirname(fileURLToPath(import.meta.url))
const source = resolve(here, '../源码/Make-Again-H5.html')
// 平台的静态资源约定是 public/assets/...，页面用 /assets/... 引用
const targetDir = resolve(here, 'src', 'assets')
const target = resolve(targetDir, 'make-again.html')

if (!existsSync(source)) {
  console.error('找不到 ../源码/Make-Again-H5.html，先在 源码 目录执行 npm run build:h5')
  process.exit(1)
}

mkdirSync(targetDir, { recursive: true })

const digest = file => createHash('sha256').update(readFileSync(file)).digest('hex')

if (existsSync(target) && digest(target) === digest(source)) {
  console.log('src/assets/make-again.html 已是最新')
} else {
  copyFileSync(source, target)
  console.log('已同步 src/assets/make-again.html（' + Math.round(statSync(target).size / 1024) + ' KB）')
}


