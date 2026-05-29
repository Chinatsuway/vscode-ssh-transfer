/**
 * 传输历史管理
 * 存储最近传输记录到 VS Code globalState
 */

import * as vscode from 'vscode';

export interface TransferRecord {
    /** 本地源路径 */
    localPath: string;
    /** 目标主机 Host 别名 */
    hostAlias: string;
    /** 远程目标路径 */
    remotePath: string;
    /** 传输时间 */
    timestamp: number;
}

const HISTORY_KEY = 'ssh-transfer.history';
const MAX_HISTORY = 10;

let _context: vscode.ExtensionContext | null = null;

/**
 * 初始化历史模块
 */
export function initHistory(context: vscode.ExtensionContext): void {
    _context = context;
}

/**
 * 获取传输历史
 */
export function getHistory(): TransferRecord[] {
    if (!_context) return [];
    return _context.globalState.get<TransferRecord[]>(HISTORY_KEY, []);
}

/**
 * 添加记录
 */
export async function addHistory(record: Omit<TransferRecord, 'timestamp'>): Promise<void> {
    if (!_context) return;

    const history = getHistory();
    // 去重：相同 localPath + hostAlias + remotePath 的只保留最新的
    const filtered = history.filter(
        r => !(r.localPath === record.localPath && r.hostAlias === record.hostAlias && r.remotePath === record.remotePath)
    );
    filtered.unshift({ ...record, timestamp: Date.now() });

    // 只保留最近 MAX_HISTORY 条
    const trimmed = filtered.slice(0, MAX_HISTORY);
    await _context.globalState.update(HISTORY_KEY, trimmed);
}

/**
 * 从历史中选择（QuickPick）
 */
export async function pickFromHistory(): Promise<TransferRecord | undefined> {
    const history = getHistory();
    if (history.length === 0) {
        vscode.window.showInformationMessage('暂无传输历史');
        return undefined;
    }

    const items: (vscode.QuickPickItem & { record: TransferRecord })[] = history.map(r => ({
        label: `${pathBasename(r.localPath)}`,
        description: `→ ${r.hostAlias}:${r.remotePath}`,
        detail: new Date(r.timestamp).toLocaleString('zh-CN'),
        record: r
    }));

    const selected = await vscode.window.showQuickPick(items, {
        placeHolder: '选择历史传输记录重新发送',
        matchOnDescription: true,
        matchOnDetail: true
    });

    return selected?.record;
}

function pathBasename(p: string): string {
    return p.split('/').pop() || p;
}
