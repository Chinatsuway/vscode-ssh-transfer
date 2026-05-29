# SSH Transfer

**零配置 SSH 文件传输** — VS Code 扩展，右键将文件/目录发送到远程 SSH 服务器。

## 为什么选择它？

| | SSH Transfer | SCP-O-Nator | Sync-Rsync |
|---|---|---|---|
| 零配置（自动读取 `~/.ssh/config`） | ✅ | ❌ | ❌ |
| 远程路径可视化浏览 | ✅ | ❌ | ❌ |
| rsync 优先 + scp 自动回退 | ✅ | ❌ | ✅ |
| 传输历史记录 | ✅ | ❌ | ❌ |

## 功能

- 🔌 **零配置** — 自动读取 `~/.ssh/config`，你已有的 SSH 主机直接可用
- 🖱️ **右键发送** — Explorer 中右键文件/目录，或编辑器标签页右键当前文件
- 📂 **远程路径浏览器** — QuickPick 界面可视化浏览远端目录，键盘完全可操作
- ⚡ **rsync 优先** — 增量传输，带进度显示；rsync 不可用时自动回退 `scp`
- 📋 **传输历史** — 自动记录最近 10 次传输，一键重复发送

## 安装

从 [VSIX 文件](https://github.com/Chinatsuway/vscode-ssh-transfer/releases) 安装，或本地构建：

```bash
git clone https://github.com/Chinatsuway/vscode-ssh-transfer.git
cd vscode-ssh-transfer
npm install
npx vsce package
code --install-extension ssh-transfer-0.1.0.vsix
```

## 使用

1. 确保 `~/.ssh/config` 已配置目标主机（如 `chinatsu`）
2. 在 VS Code Explorer 中右键文件 → **发送到远程服务器...**
3. 选择目标 SSH 主机
4. 在远程路径浏览器中选择目标目录（键盘：`↓` `↓` `Enter` 选当前目录）
5. 确认后自动传输，状态栏显示进度

## 系统要求

- **本地**：VS Code ≥ 1.85，`ssh`、`rsync`（或 `scp`）
- **远端**：运行 SSH 服务的 Linux 主机（Debian/Ubuntu/CentOS 等），`glibc ≥ 2.17`

## 许可

MIT

## 作者

Chinatsu & GitHub Copilot
