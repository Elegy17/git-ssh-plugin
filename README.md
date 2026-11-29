# Git / SSH 控制台插件

作者：Xeran · 版本：1.1.0

dsh-go 手机 App 原生插件：把 GitHub 的 SSH / Git 操作做成面板按钮。

## 功能

- 状态条显示 GitHub 连接状态，点按打开面板
- 面板内创建 SSH 公钥（填邮箱，自动生成 ed25519）
- 面板内克隆仓库（填 Git 地址，克隆到 `/root/workspace`）
- 一键切换 SSH 端口 22 / 443（按钮只显示当前端口，22 被拦时用 443）
- 在工作目录新建本地仓库并 `git init`（不调用 GitHub API）
- 下拉选择仓库后可查看状态、拉取、推送（推送前自动 add + commit）、删除本地仓库目录
- 清除本机认证信息（删除密钥、备份、ssh config 段、known_hosts、git 全局身份）

## 包内容

- `local-git-ssh/`：DSH Go 原生插件
- `skills/git-ssh/`：AI 技能，把面板选中的仓库翻译成真实路径

## 安装

1. 解压后，把 `local-git-ssh` 放到 `~/.dsh/dsh-go/plugins/`（默认 `/root/.dsh/dsh-go/plugins/`）。
2. 把 `skills/git-ssh` 放到 `~/.dsh/skills/`（技能不会随 `dsh plugin add` 自动装，必须手动放）。
3. 执行：

```sh
dsh plugin --profile web add "$HOME/.dsh/dsh-go/plugins/local-git-ssh"
```

4. 在 App「引擎」页重启引擎，插件才加载新代码。

也可以把下面这段发给 AI 让它装：

> 我解压了 Git/SSH 插件包，帮我装好：
> 1. local-git-ssh 放到 ~/.dsh/dsh-go/plugins/
> 2. skills/git-ssh 放到 ~/.dsh/skills/
> 3. 执行 dsh plugin --profile web add ~/.dsh/dsh-go/plugins/local-git-ssh
> 装完告诉我

## 使用

- 输入框上方状态条，或「全部功能 / 对话详情 → 插件」里的 `Git 控制台`
- 首次使用公钥：在面板里填邮箱 → 点「创建公钥」，把生成的公钥复制到 GitHub → Settings → SSH and GPG keys
- 面板底部「清除本机认证信息」按钮点一下执行清除
- 说「删除 README」「拉取一下」但不给路径时，AI 会读技能定位当前选中的仓库

## 卸载

```sh
dsh plugin --profile web remove local-git-ssh
rm -rf ~/.dsh/dsh-go/plugins/local-git-ssh ~/.dsh/skills/git-ssh
```

## 注意

- 创建公钥会备份旧密钥为 `id_ed25519.bak-<时间戳>`，并生成新的；新公钥必须重新加到 GitHub，否则 SSH 连接失效
- 清除只影响本机；GitHub 网页上已添加的公钥要自己去 Settings → SSH and GPG keys 删除
- 运行环境需要 `git` 与 `openssh-client`（`ssh-keygen` / `ssh`）
- 若网络拦截 22 端口，用面板端口按钮切到 443
- `state.json`、`clone-status.json`、`clone.log` 是运行时状态，打包时不放进插件包
