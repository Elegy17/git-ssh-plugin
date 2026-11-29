// DSH Go 原生插件：Git / SSH 控制台
// - 状态条：GitHub 连接状态，点按打开面板
// - 面板：创建公钥（输入邮箱）、克隆仓库（输入地址）、SSH 检测、仓库拉取/推送/状态
// 所有 git / ssh 命令都在引擎侧用 child_process 执行。
import fs from 'node:fs'
import path from 'node:path'
import { execFile, spawn } from 'node:child_process'

export const name = 'local-git-ssh'
const AUTHOR = 'Xeran'
const VERSION = '1.1.0'

const HOME = process.env.HOME || '/root'
const WORKSPACE = path.join(HOME, 'workspace')
const SSH_DIR = path.join(HOME, '.ssh')
const PUBKEY = path.join(SSH_DIR, 'id_ed25519.pub')
const PRIVKEY = path.join(SSH_DIR, 'id_ed25519')
const SSH_CONFIG = path.join(SSH_DIR, 'config')
const STATE_FILE = path.join(HOME, '.dsh', 'dsh-go', 'plugins', 'local-git-ssh', 'state.json')
const CLONE_STATUS_FILE = path.join(path.dirname(STATE_FILE), 'clone-status.json')
const CLONE_LOG_FILE = path.join(path.dirname(STATE_FILE), 'clone.log')

function run (cmd, args, ms = 20000, opts = {}) {
  return new Promise((resolve) => {
    execFile(cmd, args, {
      timeout: ms,
      maxBuffer: 512 * 1024,
      cwd: opts.cwd,
      env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
    }, (err, stdout, stderr) => {
      const out = `${stdout || ''}${stderr || ''}`.trim()
      resolve({ ok: !err, out: out || (err ? err.message : '') })
    })
  })
}

function pubkey () {
  try { return fs.readFileSync(PUBKEY, 'utf8').trim() } catch { return '' }
}

function repos () {
  try {
    return fs.readdirSync(WORKSPACE, { withFileTypes: true })
      .filter((d) => d.isDirectory() && fs.existsSync(path.join(WORKSPACE, d.name, '.git')))
      .map((d) => d.name)
      .sort()
  } catch { return [] }
}

async function sshProbe () {
  const r = await run('ssh', ['-o', 'BatchMode=yes', '-o', 'ConnectTimeout=8', '-T', 'git@github.com'])
  const m = r.out.match(/Hi\s+(\S+)!/)
  if (m) return { ok: true, user: m[1], text: `${m[1]} · 认证成功` }
  return { ok: false, user: '', text: (r.out.split('\n').slice(-1)[0] || '未连接').slice(0, 60) }
}

function currentPort () {
  try {
    const cfg = fs.readFileSync(SSH_CONFIG, 'utf8')
    const lines = cfg.split('\n')
    for (let i = 0; i < lines.length; i++) {
      if (!/^\s*Host\s+github\.com\b/i.test(lines[i])) continue
      for (let j = i + 1; j < lines.length && !/^\s*Host\s+/i.test(lines[j]); j++) {
        const m = lines[j].match(/^\s*Port\s+(\d+)/i)
        if (m) return m[1]
        if (/^\s*HostName\s+ssh\.github\.com/i.test(lines[j])) return '443'
      }
    }
  } catch {}
  return '22'
}

function setGithubPort (port) {
  const p = String(port) === '443' ? '443' : '22'
  fs.mkdirSync(SSH_DIR, { recursive: true })
  fs.chmodSync(SSH_DIR, 0o700)
  let kept = ''
  try {
    const lines = fs.readFileSync(SSH_CONFIG, 'utf8').split('\n')
    const out = []
    let skip = false
    for (const line of lines) {
      if (/^\s*Host\s+github\.com\b/i.test(line)) { skip = true; continue }
      if (skip && /^\s*Host\s+/i.test(line)) skip = false
      if (!skip) out.push(line)
    }
    kept = out.join('\n').trim()
  } catch {}
  const block = [
    'Host github.com',
    `  HostName ${p === '443' ? 'ssh.github.com' : 'github.com'}`,
    `  Port ${p}`,
    '  User git',
    '  IdentityFile ~/.ssh/id_ed25519',
    '  IdentitiesOnly yes',
    '  StrictHostKeyChecking accept-new',
  ].join('\n')
  fs.writeFileSync(SSH_CONFIG, kept ? `${kept}\n\n${block}\n` : `${block}\n`, { mode: 0o600 })
  fs.chmodSync(SSH_CONFIG, 0o600)
  return p
}

async function clearAuth () {
  const done = []
  // 删除本插件管理的密钥及备份
  try {
    const files = fs.readdirSync(SSH_DIR).filter((f) => /^id_ed25519(\.pub|\.bak-.*)?$/.test(f))
    for (const f of files) {
      await fs.promises.rm(path.join(SSH_DIR, f), { force: true })
      done.push(f)
    }
  } catch {}
  // 去掉 ssh config 里的 github 段
  const cfg = path.join(SSH_DIR, 'config')
  try {
    const lines = fs.readFileSync(cfg, 'utf8').split('\n')
    const kept = []
    let skip = false
    for (const line of lines) {
      if (/^\s*Host\s+github\.com\b/i.test(line)) { skip = true; continue }
      if (skip && /^\s*Host\s+/i.test(line)) skip = false
      if (!skip) kept.push(line)
    }
    const text = kept.join('\n').replace(/\n{3,}/g, '\n\n').trim()
    if (text) await fs.promises.writeFile(cfg, `${text}\n`)
    else await fs.promises.rm(cfg, { force: true })
  } catch {}
  // 清除 known_hosts 中的 GitHub 主机记录
  await run('ssh-keygen', ['-R', 'github.com'], 10000)
  await run('ssh-keygen', ['-R', '[ssh.github.com]:443'], 10000)
  // 清除 git 全局身份配置
  for (const k of ['user.name', 'user.email', 'core.sshCommand']) {
    await run('git', ['config', '--global', '--unset', k], 10000)
  }
  return done
}

async function createKey (email) {
  const mail = String(email || '').trim()
  if (!mail) return { ok: false, out: '请先填写邮箱' }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(mail)) return { ok: false, out: '邮箱格式不对' }
  await fs.promises.mkdir(SSH_DIR, { recursive: true })
  await fs.promises.chmod(SSH_DIR, 0o700)
  if (fs.existsSync(PRIVKEY) || fs.existsSync(PUBKEY)) {
    const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14)
    if (fs.existsSync(PRIVKEY)) await fs.promises.copyFile(PRIVKEY, `${PRIVKEY}.bak-${stamp}`)
    if (fs.existsSync(PUBKEY)) await fs.promises.copyFile(PUBKEY, `${PUBKEY}.bak-${stamp}`)
    await fs.promises.rm(PRIVKEY, { force: true })
    await fs.promises.rm(PUBKEY, { force: true })
  }
  const r = await run('ssh-keygen', ['-t', 'ed25519', '-C', mail, '-f', PRIVKEY, '-N', ''], 20000)
  if (!r.ok) return { ok: false, out: r.out }
  await fs.promises.chmod(PRIVKEY, 0o600)
  return { ok: true, out: pubkey() }
}

let cached = { ok: null, user: '', text: '检测中…' }
let selected = ''
let emailDraft = ''
let cloneDraft = ''
let repoNameDraft = ''
let repoResult = ''
let repoResultAt = 0

function repoInfo () {
  return repoResultAt && Date.now() - repoResultAt > 15000 ? '' : repoResult
}

function repoInfoPatched (text) {
  repoResult = text
  repoResultAt = Date.now()
  return { repoResult: repoInfo() }
}

function loadSelected () {
  try {
    const data = JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'))
    return typeof data.repo === 'string' ? data.repo : ''
  } catch { return '' }
}

function saveSelected (name) {
  try {
    fs.mkdirSync(path.dirname(STATE_FILE), { recursive: true })
    fs.writeFileSync(STATE_FILE, JSON.stringify({ repo: name }))
  } catch {}
}

selected = loadSelected()

function readCloneStatus () {
  try { return JSON.parse(fs.readFileSync(CLONE_STATUS_FILE, 'utf8')) } catch { return { state: 'idle' } }
}

function writeCloneStatus (obj) {
  try {
    fs.mkdirSync(path.dirname(CLONE_STATUS_FILE), { recursive: true })
    fs.writeFileSync(CLONE_STATUS_FILE, JSON.stringify(obj))
  } catch {}
}

function cloneInfo () {
  const st = readCloneStatus()
  if (st.state === 'running') return `克隆中：${st.name || ''} → ${st.target || ''}`
  if (st.state === 'done' || st.state === 'fail') {
    if (st.finished && Date.now() - st.finished > 20000) return ''
    return st.state === 'done' ? `克隆完成：${st.name || ''}` : `克隆失败：${(st.tail || '').slice(0, 70)}`
  }
  return ''
}

function cloneName (url) {
  const s = String(url || '').replace(/\.git\/?$/, '').replace(/\/+$/, '')
  const name = s.split(/[/:]/).filter(Boolean).pop() || ''
  return /^[A-Za-z0-9._-]{1,100}$/.test(name) ? name : ''
}

export function apply (ctx) {
  ctx.inject(['dshGo'], (ctx) => {
    ctx.dshGo.strip('git-status', (scope, emit) => {
      const tick = () => emit({
        text: cached.ok === null ? 'GitHub 检测中' : (cached.ok ? `GitHub ${cached.user}` : 'GitHub 未连接'),
        icon: 'fork',
      })
      tick()
      const probe = async () => { cached = await sshProbe(); tick() }
      probe()
      const timer = setInterval(probe, 60000)
      return () => clearInterval(timer)
    })

    ctx.dshGo.panel('git-panel', {
      view: () => {
        const names = repos()
        const repoOptions = names.length ? names : ['（暂无仓库）']
        return {
        v: 2,
        type: 'stack',
        title: 'Git / SSH',
        children: [
          { type: 'keyValue', items: [['作者', AUTHOR], ['版本', VERSION]] },
          { type: 'metric', label: '连接状态', value: { $: 'data.status' }, tone: { $: 'data.tone' }, caption: { $: 'data.detail' } },
          { type: 'actions', items: [
            { label: { $: 'data.portLabel' }, action: 'toggle-port' },
            { label: '复制公钥', action: 'copy-key' },
            { label: '重新检测', action: 'recheck' },
            { label: '刷新', action: 'refresh' },
          ] },
          { type: 'textField', label: '邮箱', bind: 'data.email', placeholder: 'name@example.com' },
          { type: 'actions', items: [
            { label: '创建公钥', action: { id: 'create-key', args: { email: { $: 'data.email' } } } },
          ] },
          { type: 'textField', label: 'Git 地址', bind: 'data.cloneUrl', placeholder: 'git@github.com:user/repo.git' },
          { type: 'text', text: { $: 'data.cloneInfo' }, tone: 'muted' },
          { type: 'actions', items: [
            { label: '克隆仓库', action: { id: 'clone', args: { url: { $: 'data.cloneUrl' } } } },
          ] },
          { type: 'text', text: '新建本地仓库', tone: 'muted' },
          { type: 'textField', label: '仓库名', bind: 'data.repoName', placeholder: 'my-new-repo' },
          { type: 'actions', items: [
            { label: '创建仓库', action: { id: 'create-repo', args: { name: { $: 'data.repoName' } } } },
          ] },
          { type: 'select', label: '仓库', bind: 'data.selectedRepo', options: repoOptions, onChange: { id: 'pick', args: { repo: { $: 'data.selectedRepo' } } } },
          { type: 'text', text: { $: 'data.selectedHint' }, tone: 'muted' },
          { type: 'actions', items: [
            { label: '状态', action: 'repo-status' },
            { label: '拉取', action: 'repo-pull' },
            { label: '推送', action: 'repo-push' },
            { label: '删除仓库', action: 'repo-delete' },
          ] },
          { type: 'text', text: { $: 'data.repoResult' }, tone: 'muted' },
          { type: 'actions', items: [
            { label: { $: 'data.clearLabel' }, action: 'clear-auth' },
          ] },
        ],
        }
      },
      data: (scope, emit) => {
        const push = (full = false) => {
          const base = {
            status: cached.ok === null ? '检测中' : (cached.ok ? '已连接' : '未连接'),
            tone: cached.ok === null ? 'info' : (cached.ok ? 'good' : 'warn'),
            detail: cached.text,
            portLabel: `端口 ${currentPort()}`,
            clearLabel: '清除本机认证信息',
            cloneInfo: cloneInfo(),
            repoResult: repoInfo(),
            selectedRepo: selected,
            selectedHint: selected ? `当前：${selected}` : '先选一个仓库',
          }
          if (!full) { emit(base); return }
          if (selected && !repos().includes(selected)) selected = ''
          emit({
            ...base,
            email: emailDraft,
            cloneUrl: cloneDraft,
            repoName: repoNameDraft,
          })
        }
        if (selected && !repos().includes(selected)) { selected = ''; saveSelected('') }
        push(true)
        let alive = true
        const poll = async () => {
          cached = await sshProbe()
          if (!alive) return
          push()
        }
        poll()
        const timer = setInterval(poll, 15000)
        return () => { alive = false; clearInterval(timer) }
      },
      actions: {
        refresh: () => {
          writeCloneStatus({ state: 'idle' })
          repoResult = ''
          repoResultAt = 0
          const list = repos()
          if (selected && !list.includes(selected)) selected = ''
          return {
            patch: {
              status: cached.ok === null ? '检测中' : (cached.ok ? '已连接' : '未连接'),
              tone: cached.ok === null ? 'info' : (cached.ok ? 'good' : 'warn'),
              detail: cached.text,
              portLabel: `端口 ${currentPort()}`,
              clearLabel: '清除本机认证信息',
              cloneInfo: '',
              repoResult: '',
              selectedRepo: selected,
              selectedHint: selected ? `当前：${selected}` : '先选一个仓库',
              email: emailDraft,
              cloneUrl: cloneDraft,
              repoName: repoNameDraft,
            },
            toast: '已刷新',
          }
        },
        'toggle-port': () => {
          const next = currentPort() === '443' ? '22' : '443'
          const p = setGithubPort(next)
          cached = { ok: null, user: '', text: `已切换到 ${p} 端口，请重新检测` }
          return {
            patch: {
              status: '检测中',
              tone: 'info',
              detail: cached.text,
              portLabel: `端口 ${p}`,
            },
            toast: `已切换到 ${p} 端口`,
          }
        },
        'copy-key': () => {
          const k = pubkey()
          return k ? { copy: k, toast: '公钥已复制' } : { toast: '没有找到公钥' }
        },
        recheck: () => ({
          pending: { label: '正在检测', timeoutMs: 30000 },
          result: async () => {
              cached = await sshProbe()
              return { patch: { status: cached.ok ? '已连接' : '未连接', detail: cached.text }, toast: cached.ok ? '已连接 GitHub' : '未连接 GitHub' }
          },
        }),
        'create-key': (scope, event) => {
          const mail = event.value?.email ?? ''
          emailDraft = String(mail)
          return {
            pending: { label: '正在创建公钥', timeoutMs: 30000 },
            result: async () => {
              const r = await createKey(mail)
              cached = { ok: null, user: '', text: '密钥已更换，请重新检测' }
              return {
                toast: r.ok ? '公钥已创建' : '创建失败',
                ...(r.ok ? { copy: r.out, insert: r.out.slice(0, 2000) } : { insert: r.out.slice(0, 2000) }),
              }
            },
          }
        },
        clone: (scope, event) => {
          const url = String(event.value?.url || '').trim()
          cloneDraft = url
          if (!/^git@|^https?:\/\//.test(url)) return { toast: '请填写 Git 地址' }
          const name = cloneName(url)
          if (!name) return { toast: '无法从地址识别仓库名' }
          const target = path.join(WORKSPACE, name)
          if (fs.existsSync(target)) return { toast: '目标目录已存在' }
          fs.mkdirSync(path.dirname(CLONE_LOG_FILE), { recursive: true })
          const log = fs.openSync(CLONE_LOG_FILE, 'w')
          const info = { state: 'running', name, target, started: Date.now() }
          writeCloneStatus(info)
          const child = spawn('git', ['clone', '--progress', url, target], {
            cwd: WORKSPACE,
            detached: true,
            stdio: ['ignore', log, log],
            env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
          })
          child.unref()
          child.on('exit', (code) => {
            let tail = ''
            try { tail = fs.readFileSync(CLONE_LOG_FILE, 'utf8').trim().split('\n').slice(-2).join(' ').slice(0, 200) } catch {}
            writeCloneStatus({ ...info, state: code === 0 ? 'done' : 'fail', code, tail, finished: Date.now() })
          })
          return { toast: `已开始克隆 ${name}`, patch: { cloneInfo: cloneInfo() } }
        },
        'create-repo': (scope, event) => {
          const name = String(event.value?.name || '').trim()
          repoNameDraft = name
          if (!/^[A-Za-z0-9._-]{1,100}$/.test(name)) return { toast: '仓库名只能用字母、数字、点、下划线、横线' }
          return {
            pending: { label: '正在创建本地仓库', timeoutMs: 30000 },
            result: async () => {
              const dir = path.join(WORKSPACE, name)
              try {
                await fs.promises.mkdir(dir, { recursive: false })
              } catch (e) {
                return { toast: e.code === 'EEXIST' ? '目录已存在' : '创建失败', insert: e.message.slice(0, 2000) }
              }
              const r = await run('git', ['init', '-b', 'main', dir], 15000)
              if (!r.ok) return { toast: '初始化失败', insert: r.out.slice(0, 2000) }
              return {
                toast: '本地仓库已创建',
                insert: `${dir}\n${r.out}`.slice(0, 2000),
              }
            },
          }
        },
        pick: (scope, event) => {
          selected = event.value?.repo || ''
          saveSelected(selected)
          return { patch: { selectedHint: selected ? `当前：${selected}` : '先选一个仓库' } }
        },
        'repo-status': () => ({
          pending: { label: '读取状态', timeoutMs: 15000 },
          result: async () => {
              if (!selected) return { toast: '先选择一个仓库' }
              const r = await run('git', ['-C', path.join(WORKSPACE, selected), 'status', '-sb'], 12000)
              return { toast: '状态已更新', patch: repoInfoPatched(`${selected}：${r.out.split('\n')[0] || '无输出'}`.slice(0, 300)) }
          },
        }),
        'repo-pull': () => ({
          pending: { label: '正在拉取', timeoutMs: 60000 },
          result: async () => {
              if (!selected) return { toast: '先选择一个仓库' }
              const r = await run('git', ['-C', path.join(WORKSPACE, selected), 'pull'], 55000)
              return { toast: r.ok ? '拉取完成' : '拉取失败', patch: repoInfoPatched(`${selected}：${r.out || '无输出'}`.slice(0, 300)) }
          },
        }),
        'repo-push': () => ({
          pending: { label: '正在提交并推送', timeoutMs: 60000 },
          result: async () => {
              if (!selected) return { toast: '先选择一个仓库' }
              const dir = path.join(WORKSPACE, selected)
              const a = await run('git', ['-C', dir, 'add', '-A'], 10000)
              if (!a.ok) {
                return { toast: '添加文件失败', patch: repoInfoPatched(`${selected}：添加文件失败 ${a.out}`.slice(0, 300)) }
              }
              const st = await run('git', ['-C', dir, 'status', '--porcelain'], 10000)
              let commitOut = '无新改动'
              if (st.out) {
                const opts = ['-C', dir, '-c', `user.name=${AUTHOR}`, '-c', 'user.email=xeran@local']
                const c = await run('git', [...opts, 'commit', '-m', 'update via Git/SSH panel'], 20000)
                if (!c.ok) {
                  return { toast: '提交失败', patch: repoInfoPatched(`${selected}：提交失败 ${c.out}`.slice(0, 300)) }
                }
                commitOut = `已提交 ${c.out.split('\n')[0]}`
              }
              const p = await run('git', ['-C', dir, 'push'], 55000)
              const pushText = p.out === 'Everything up-to-date' ? '远端已是最新' : (p.out || '无输出')
              return { toast: p.ok ? '提交并推送完成' : '推送失败', patch: repoInfoPatched(`${selected}：${commitOut}；${pushText}`.slice(0, 300)) }
          },
        }),
        'repo-delete': () => {
          if (!selected) return { toast: '先选择一个仓库' }
          const name = selected
          if (!/^[A-Za-z0-9._-]{1,100}$/.test(name)) return { toast: '仓库名不合法' }
          const dir = path.join(WORKSPACE, name)
          if (!fs.existsSync(path.join(dir, '.git'))) return { toast: '选中的不是本地仓库' }
          fs.rmSync(dir, { recursive: true, force: true })
          selected = ''
          saveSelected('')
          return { toast: `已删除 ${name}`, patch: { selectedHint: '先选一个仓库' } }
        },
        'clear-auth': (scope, event) => {
          if (event.value?.confirmed === false) return {}
          return {
            pending: { label: '正在清除', timeoutMs: 30000 },
            result: async () => {
              const removed = await clearAuth()
              cached = { ok: false, user: '', text: '认证信息已清除' }
              emailDraft = ''
              cloneDraft = ''
              return {
                patch: { status: '未连接', tone: 'warn', detail: '认证信息已清除', clearLabel: '清除本机认证信息' },
                toast: `已清除 ${removed.length} 个密钥文件`,
              }
            },
          }
        },
      },
    })
  })
}
