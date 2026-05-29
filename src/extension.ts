/**
 * SSH Transfer — VS Code Extension
 * 右键发送文件到远程 SSH 服务器
 */

import * as vscode from 'vscode';
import * as path from 'path';
import * as fs from 'fs';
import { parseSshConfig, resolveHost, SshHost } from './sshConfig';
import { browseRemotePath } from './remoteBrowser';
import { transferFile } from './transfer';
import { initHistory, addHistory, pickFromHistory } from './history';

/**
 * 扩展激活入口
 */
export function activate(context: vscode.ExtensionContext): void {
    // 初始化历史模块
    initHistory(context);

    // 注册命令：从 Explorer 右键发送
    context.subscriptions.push(
        vscode.commands.registerCommand('ssh-transfer.sendToServer', async (clickedFile: vscode.Uri) => {
            await handleSendToServer(clickedFile);
        })
    );

    // 注册命令：从编辑器标签页发送当前文件
    context.subscriptions.push(
        vscode.commands.registerCommand('ssh-transfer.sendToServerFromEditor', async () => {
            const editor = vscode.window.activeTextEditor;
            if (editor) {
                await handleSendToServer(editor.document.uri);
            } else {
                vscode.window.showWarningMessage('没有打开的编辑器文件');
            }
        })
    );

    // 注册命令：查看传输历史
    context.subscriptions.push(
        vscode.commands.registerCommand('ssh-transfer.transferHistory', async () => {
            const record = await pickFromHistory();
            if (record && fs.existsSync(record.localPath)) {
                const host = parseSshConfig().find(h => h.alias === record.hostAlias);
                if (host) {
                    await executeTransfer(record.localPath, host, record.remotePath);
                } else {
                    vscode.window.showErrorMessage(`找不到主机 ${record.hostAlias}，请检查 ~/.ssh/config`);
                }
            } else if (record && !fs.existsSync(record.localPath)) {
                vscode.window.showErrorMessage(`文件不存在: ${record.localPath}`);
            }
        })
    );
}

/**
 * 处理发送到服务器的核心逻辑
 */
async function handleSendToServer(fileUri?: vscode.Uri): Promise<void> {
    // 如果没有传入文件（从命令面板调用），让用户选择文件
    if (!fileUri) {
        const files = await vscode.window.showOpenDialog({
            canSelectFiles: true,
            canSelectFolders: true,
            canSelectMany: false,
            openLabel: '选择要发送的文件/目录'
        });
        if (!files || files.length === 0) return;
        fileUri = files[0];
    }

    const localPath = fileUri.fsPath;

    // 1. 选择目标主机
    const host = await pickHost();
    if (!host) return;

    // 2. 浏览远程路径
    const remotePath = await browseRemotePath(host);
    if (!remotePath) return;

    // 3. 确认传输
    const fileName = path.basename(localPath);
    const confirmed = await showConfirmDialog(fileName, host.alias, remotePath, localPath);
    if (!confirmed) return;

    // 4. 执行传输
    await executeTransfer(localPath, host, remotePath);
}

/**
 * 弹出主机选择器
 */
async function pickHost(): Promise<SshHost | undefined> {
    const hosts = parseSshConfig();

    if (hosts.length === 0) {
        const action = await vscode.window.showErrorMessage(
            '未在 ~/.ssh/config 中找到任何 SSH 主机',
            '创建配置'
        );
        if (action === '创建配置') {
            const doc = await vscode.workspace.openTextDocument({
                language: 'ssh_config',
                content: '# SSH Config 示例\nHost myserver\n    HostName 1.2.3.4\n    User root\n    Port 22\n'
            });
            await vscode.window.showTextDocument(doc);
        }
        return undefined;
    }

    // 构建 QuickPick 项
    const items: (vscode.QuickPickItem & { host: SshHost })[] = hosts.map(h => ({
        label: h.alias,
        description: `${h.user}@${h.hostname}:${h.port}`,
        detail: h.identityFile ? `🔑 ${h.identityFile}` : '🔓 无密钥',
        host: h
    }));

    const selected = await vscode.window.showQuickPick(items, {
        placeHolder: '选择目标 SSH 主机',
        matchOnDescription: true,
        matchOnDetail: true
    });

    return selected?.host;
}

/**
 * 显示确认对话框
 */
async function showConfirmDialog(
    fileName: string,
    hostAlias: string,
    remotePath: string,
    localPath: string
): Promise<boolean> {
    const isDir = fs.statSync(localPath).isDirectory();
    const icon = isDir ? '📁' : '📄';
    const type = isDir ? '目录' : '文件';

    const selection = await vscode.window.showInformationMessage(
        `确认发送${type} "${fileName}" 到 ${hostAlias}:${remotePath}？`,
        { modal: true },
        '发送 (rsync)',
        '取消'
    );

    return selection === '发送 (rsync)';
}

/**
 * 执行传输并显示进度
 */
async function executeTransfer(
    localPath: string,
    host: SshHost,
    remotePath: string
): Promise<void> {
    const fileName = path.basename(localPath);

    await vscode.window.withProgress(
        {
            location: vscode.ProgressLocation.Notification,
            title: `发送 ${fileName} → ${host.alias}`,
            cancellable: true
        },
        async (progress, token) => {
            const result = await transferFile(
                { localPath, remoteTarget: remotePath, host },
                progress,
                token
            );

            if (result.success) {
                // 添加到历史记录
                await addHistory({
                    localPath,
                    hostAlias: host.alias,
                    remotePath
                });

                vscode.window.showInformationMessage(
                    `✅ 已发送 "${fileName}" 到 ${host.alias}:${remotePath}`
                );
            } else if (result.error === '已取消') {
                vscode.window.showInformationMessage('传输已取消');
            } else {
                const retry = await vscode.window.showErrorMessage(
                    `传输失败: ${result.error}`,
                    '重试',
                    '取消'
                );
                if (retry === '重试') {
                    await executeTransfer(localPath, host, remotePath);
                }
            }
        }
    );
}

/**
 * 扩展停用
 */
export function deactivate(): void {
    // 清理
}
