/**
 * 校验 package-lock.json 中不混入 registry.antgroup-inc.cn 的 resolved 地址，
 * 在 .aci.yml 中先于 tnpm run check 执行，混入即失败。
 *
 * 校验对象是 git HEAD 提交版而非工作区文件：CI 的 nodeVersion 安装步骤（node@20）会用
 * .utoo.toml 的 registry（antgroup）把 workspace 里的 lock 整体重写，属于 CI 环境的
 * 正常行为，不该被拦；要守住的是仓库里实际提交的内容。
 *
 * 背景：ut 的默认 registry 来自 .utoo.toml（registry.antgroup-inc.cn），增量安装新包时会把该
 * 域名写进 lock 的 resolved 字段。修复方式：
 *   rm -rf node_modules package-lock.json
 *   ut install --registry https://registry.npmmirror.com --cache-dir $(mktemp -d)
 */
import { execSync } from 'node:child_process'
import fs from 'node:fs'

const BAD_REGISTRY = 'registry.antgroup-inc.cn'

// 优先取 HEAD 提交版；不在 git 环境时退回工作区文件
const readLock = () => {
  try {
    return execSync('git show HEAD:package-lock.json', { encoding: 'utf8' })
  } catch {
    return fs.readFileSync('package-lock.json', 'utf8')
  }
}

try {
  const lock = readLock()
  if (lock.includes(BAD_REGISTRY)) {
    console.error(`[check] HEAD 提交的 package-lock.json 中存在 ${BAD_REGISTRY}，请重新生成 lock：
  rm -rf node_modules package-lock.json
  ut install --registry https://registry.npmmirror.com --cache-dir \$(mktemp -d)`)
    process.exit(1)
  }
} catch (e) {
  console.error(`[check] 无法读取 package-lock.json：${e?.message ?? e}`)
  process.exit(1)
}
