/**
 * 远程路径浏览器
 * 通过 SSH 列出远程目录，提供 QuickPick 交互式选择
 */

import * as cp from 'child_process';
import * as vscode from 'vscode';
import { SshHost, buildSshOptions } from './sshConfig';

interface DirEntry {
    name: string;
    isDir: boolean;
}

interface PathQuickPickItem extends vscode.QuickPickItem {
    /** 完整路径 */
    fullPath: string;
    /** 是否为目录 */
    isDir: boolean;
    /** 是否为上级目录导航项 */
    isParent?: boolean;
    /** 是否选择当前目录 */
    isSelectCurrent?: boolean;
}

/** 同一路径的缓存有效期（毫秒） */
const CACHE_TTL = 5000;
const pathCache = new Map<string, { entries: DirEntry[]; timestamp: number }>();

/**
 * 动态获取远端 home 目录（缓存，避免重复 SSH 调用）
 */
const remoteHomeCache = new Map<string, string>();

async function resolveRemoteHome(host: SshHost): Promise<string> {
    const key = `${host.user}@${host.hostname}:${host.port}`;
    if (remoteHomeCache.has(key)) {
        return remoteHomeCache.get(key)!;
    }

    const sshArgs = buildSshOptions(host);
    const remote = `${host.user}@${host.hostname}`;

    return new Promise((resolve) => {
        cp.execFile('ssh', [...sshArgs, remote, 'echo $HOME'], { timeout: 5000 }, (error, stdout) => {
            const home = error ? `/home/${host.user}` : stdout.trim() || `/home/${host.user}`;
            remoteHomeCache.set(key, home);
            resolve(home);
        });
    });
}

/**
 * 弹出远程路径浏览器，返回用户选择的目录路径
 */
export async function browseRemotePath(
    host: SshHost,
    initialPath?: string
): Promise<string | undefined> {
    // 默认起始路径：初始值 > 远端 $HOME > 本地推断
    let currentPath = initialPath || await resolveRemoteHome(host);
    const remoteHome = await resolveRemoteHome(host);

    // 展开 ~
    if (currentPath.startsWith('~')) {
        currentPath = currentPath.replace(/^~/, remoteHome);
    }

    const sshArgs = buildSshOptions(host);

    while (true) {
        const entries = await listRemoteDir(host, currentPath, sshArgs);

        const items: PathQuickPickItem[] = [];

        // 上级目录
        const parentPath = currentPath.split('/').slice(0, -1).join('/') || '/';
        items.push({
            label: '📁 ../',
            description: parentPath,
            fullPath: parentPath,
            isDir: true,
            isParent: true,
        });

        // 选择当前目录
        items.push({
            label: '✅ .  （选择当前目录）',
            description: currentPath,
            detail: '按 Enter 确认选择此目录为传输目标',
            fullPath: currentPath,
            isDir: true,
            isSelectCurrent: true,
        });

        // 排序：目录在前，文件在后，均按字母排序
        const sorted = entries.sort((a, b) => {
            if (a.isDir !== b.isDir) return a.isDir ? -1 : 1;
            return a.name.localeCompare(b.name);
        });

        for (const entry of sorted) {
            const fullPath = currentPath.replace(/\/$/, '') + '/' + entry.name;
            items.push({
                label: entry.isDir ? `📁 ${entry.name}/` : `📄 ${entry.name}`,
                description: entry.isDir ? '目录' : '文件',
                fullPath,
                isDir: entry.isDir
            });
        }

        // 底部提示
        if (entries.length > 200) {
            items.push({
                label: '⚠ 结果过多（>200），建议手动输入路径',
                fullPath: '',
                isDir: false,
                alwaysShow: true
            });
        }

        const quickPick = vscode.window.createQuickPick<PathQuickPickItem>();
        quickPick.title = '📂 选择远程目标路径';
        quickPick.placeholder = currentPath;
        quickPick.items = items;
        quickPick.canSelectMany = false;
        quickPick.matchOnDescription = true;

        // 按钮
        quickPick.buttons = [
            {
                iconPath: new vscode.ThemeIcon('arrow-up'),
                tooltip: '上级目录'
            } as vscode.QuickInputButton,
            {
                iconPath: new vscode.ThemeIcon('check'),
                tooltip: '选择当前目录'
            } as vscode.QuickInputButton
        ];

        // 监听选择
        const selected = await new Promise<{ path: string; action: 'enter' | 'select' } | undefined>((resolve) => {
            // 防止 onDidHide 与 onDidAccept / onDidTriggerButton 重复 resolve
            let resolved = false;

            quickPick.onDidAccept(() => {
                const selected = quickPick.selectedItems[0];
                if (!selected) {
                    const value = quickPick.value.trim();
                    if (value) {
                        let resolvedPath = value;
                        if (resolvedPath.startsWith('~')) {
                            resolvedPath = resolvedPath.replace(/^~/, remoteHome);
                        }
                        if (!resolvedPath.startsWith('/')) {
                            resolvedPath = currentPath.replace(/\/$/, '') + '/' + resolvedPath;
                        }
                        resolved = true;
                        quickPick.hide();
                        resolve({ path: resolvedPath, action: 'enter' });
                        return;
                    }
                    return;
                }

                if (selected.isParent) {
                    resolved = true;
                    quickPick.hide();
                    resolve({ path: selected.fullPath, action: 'enter' });
                } else if (selected.isSelectCurrent) {
                    resolved = true;
                    quickPick.hide();
                    resolve({ path: selected.fullPath, action: 'select' });
                } else if (selected.isDir) {
                    resolved = true;
                    quickPick.hide();
                    resolve({ path: selected.fullPath, action: 'enter' });
                }
                // 文件不可选
            });

            quickPick.onDidTriggerButton((btn) => {
                if (btn.tooltip === '上级目录') {
                    const parent = currentPath.split('/').slice(0, -1).join('/') || '/';
                    resolved = true;
                    quickPick.hide();
                    resolve({ path: parent, action: 'enter' });
                } else if (btn.tooltip === '选择当前目录') {
                    resolved = true;
                    quickPick.hide();
                    resolve({ path: currentPath, action: 'select' });
                }
            });

            quickPick.onDidHide(() => {
                quickPick.dispose();
                // 仅当未被其他回调 resolve 时才视为取消
                if (!resolved) {
                    resolve(undefined);
                }
            });

            quickPick.show();
        });

        if (!selected) {
            return undefined; // 用户取消
        }

        if (selected.action === 'select') {
            return selected.path; // 确认选择
        }

        // action === 'enter'，导航到新路径
        currentPath = selected.path;
    }
}

/**
 * 列出远程目录内容
 */
async function listRemoteDir(
    host: SshHost,
    remotePath: string,
    sshArgs: string[]
): Promise<DirEntry[]> {
    // 检查缓存
    const cacheKey = `${host.hostname}:${host.port}:${remotePath}`;
    const cached = pathCache.get(cacheKey);
    if (cached && Date.now() - cached.timestamp < CACHE_TTL) {
        return cached.entries;
    }

    const remote = `${host.user}@${host.hostname}`;

    return new Promise((resolve) => {
        // ls -1pA: 一行一个，目录加 /，不显示 . 和 ..
        const lsArgs = [...sshArgs, remote, 'ls -1pA ' + shellEscape(remotePath) + ' 2>/dev/null'];

        cp.execFile('ssh', lsArgs, { timeout: 5000, maxBuffer: 1024 * 1024 }, (error, stdout) => {
            if (error) {
                // 路径不存在或无权限
                resolve([]);
                return;
            }

            const lines = stdout.trim().split('\n').filter(Boolean);
            const entries: DirEntry[] = [];

            for (const line of lines) {
                const isDir = line.endsWith('/');
                const name = isDir ? line.slice(0, -1) : line;
                // 过滤掉隐藏文件（以 . 开头）
                if (name.startsWith('.')) continue;
                entries.push({ name, isDir });
            }

            // 写入缓存
            pathCache.set(cacheKey, { entries, timestamp: Date.now() });

            resolve(entries);
        });
    });
}

/**
 * 简单的 shell 转义（防止路径含空格导致问题）
 */
function shellEscape(str: string): string {
    return `'${str.replace(/'/g, "'\\''")}'`;
}
