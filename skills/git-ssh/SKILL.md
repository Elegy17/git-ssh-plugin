---
name: git-ssh
description: 配合 dsh-go 的 Git 控制台插件（local-git-ssh，原 Git/SSH 插件）使用：把用户在面板里选中的仓库翻译成 /root/workspace 下的真实路径，处理「删那个 README」「拉取一下」「推上去」这类没写全路径的本地仓库操作。用户提到插件里选的仓库、本地仓库文件、工作目录仓库，或只说文件名没给路径时先加载。Do not use for GitHub account actions (creating remote repos, tokens) — those are not what this plugin or skill does.
whenToUse: The user refers to a selected repo, a repo file, or asks to pull/push/delete/clone a local repo without a full path. Not for general chat, and not for GitHub website/account work.
---

# Git 控制台插件配套技能

把用户在 dsh-go 面板里选中的仓库，落到 `/root/workspace` 的真实路径上。用户只说文件名、没说哪个仓库时，先查选择状态，不要凭记忆猜。

## 先读选择状态

插件把当前仓库写在：

```
/root/.dsh/dsh-go/plugins/local-git-ssh/state.json
```

内容是 `{"repo":"仓库名"}`，对应的目录是 `/root/workspace/<仓库名>`。

- 文件不存在、`repo` 为空、或目录里没有 `.git` 时，别猜，请用户给出仓库名或完整路径
- 选择跨面板重开保持，仓库删掉后会被清空
- 用户刚在面板里切过仓库时，以这次读到的为准

读状态是定位手段，不是要汇报给用户的内容。用户指令已经明确时（删除某个仓库、拉取、推送），查完直接做，结果一两句说完；只有目标有歧义才先确认。

## 定位文件

用户说「删除 README」「改一下那个文件」时：

1. 用 glob 在 `/root/workspace/<repo>/` 下找，如 `**/README.md`
2. 多个匹配就列出来让用户确认，不直接动手
3. 单一匹配且用户已明确要删/改，直接执行
4. 读内容用 read，不用 cat

例：`state.json` 里是 `{"repo":"dsh-Go"}`，用户说「删除根目录介绍文件」→ `/root/workspace/dsh-Go/README.md` 和 `README.en.md`。

## 插件约定

- 插件本体在 `/root/.dsh/dsh-go/plugins/local-git-ssh/`
- 工作目录固定 `/root/workspace`，克隆落到 `/root/workspace/<仓库名>`
- `state.json`、`clone-status.json`、`clone.log` 是运行时状态，打包时排除
- 「拉取/推送」指本地 `git pull` / `git push`

## 边界

- 不处理 GitHub 账号、Token、网页设置，插件没有这些能力
- 用户给了完整绝对路径时直接用，不必再读 `state.json`
- 路径里的空格和特殊字符原样处理，不要截断
