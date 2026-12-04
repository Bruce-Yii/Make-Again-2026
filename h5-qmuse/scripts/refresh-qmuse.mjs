/**
 * 刷新所有 @qmuse/* 依赖到各自 spec 允许的最新版本（dist-tag 拉 tag 最新版，semver range 拉 range 内最新稳定版），
 * 只更新 node_modules 与 package-lock.json，不改写 package.json 中的 spec。
 *
 * 机制：删除 lock 中 @qmuse/* 条目后执行 ut install <pkg>@<spec>，强制 ut 重新解析这些包；其余包仍按 lock 安装。
 * - 通过 postinstall 在 npm install / npm ci / ut install 之后自动执行；
 *   以 QMUSE_TEMPLATE_DEPS_REFRESH 环境变量做递归保护（ut 跑脚本时不设置 npm_command，不能用 npm 的约定变量）。
 * - dependencies 与 devDependencies 分开调用，devDependencies 记得带 -D，否则会被 ut 搬进 dependencies。
 * - 任何异常（网络/registry/parse 等）都只警告不退出非零，避免拖垮整个安装。
 */
import { execSync } from 'node:child_process'
import fs from 'node:fs'

let lockPath = 'package-lock.json'
let lockBackup = null

const restoreLock = () => {
  if (lockBackup === null) return
  try {
    fs.writeFileSync(lockPath, lockBackup)
  } catch {
    // 恢复失败时保持现状；lock 与 node_modules 至多短暂不一致，下次安装会重新生成
  }
}

try {
  if (process.env.QMUSE_TEMPLATE_DEPS_REFRESH === '1') {
    process.exit(0)
  }

  const pkg = JSON.parse(fs.readFileSync('package.json', 'utf8'))
  const depTargets = Object.entries(pkg.dependencies ?? {}).filter(([name]) =>
    name.startsWith('@qmuse/'),
  )
  const devTargets = Object.entries(pkg.devDependencies ?? {}).filter(([name]) =>
    name.startsWith('@qmuse/'),
  )
  const targets = [...depTargets, ...devTargets]

  if (targets.length === 0) {
    process.exit(0)
  }

  try {
    lockBackup = fs.readFileSync(lockPath, 'utf8')
    const lock = JSON.parse(lockBackup)
    for (const [name] of targets) {
      delete lock.packages[`node_modules/${name}`]
    }
    fs.writeFileSync(lockPath, JSON.stringify(lock, null, 2))
  } catch {
    // lock 不存在或不可读时跳过删除，直接安装，ut 会完整解析
  }

  const runUtInstall = (list, flag) => {
    const args = list.map(([name, spec]) => `"${name}@${spec}"`).join(' ')
    execSync(`ut install ${args} ${flag} --quiet`, {
      stdio: 'inherit',
      env: { ...process.env, QMUSE_TEMPLATE_DEPS_REFRESH: '1' },
    })
  }

  try {
    if (depTargets.length > 0) {
      runUtInstall(depTargets, '')
    }
    if (devTargets.length > 0) {
      runUtInstall(devTargets, '-D')
    }
  } catch {
    restoreLock()
    console.warn('[refresh-qmuse] ut install 失败，本次按 package-lock.json 中的版本安装。')
    process.exit(0)
  }

  const versions = targets.map(([name]) => {
    try {
      const v = JSON.parse(fs.readFileSync(`node_modules/${name}/package.json`, 'utf8')).version
      return `${name}@${v}`
    } catch {
      return name
    }
  })
  console.log(`[refresh-qmuse] ${versions.join(', ')}`)
  process.exit(0)
} catch (e) {
  restoreLock()
  console.warn(`[refresh-qmuse] 脚本异常，已跳过刷新，不影响本次安装：${e?.message ?? e}`)
  process.exit(0)
}
