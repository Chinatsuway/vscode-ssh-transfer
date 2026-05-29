/**
 * 文件传输模块
 * 使用 rsync（首选）或 scp 执行传输
 */

import * as cp from 'child_process';
import * as path from 'path';
import * as vscode from 'vscode';
import { SshHost, buildSshOptions, buildScpOptions } from './sshConfig';

export interface TransferTask {
    localPath: string;
    remoteTarget: string;
    host: SshHost;
}

export interface TransferResult {
    success: boolean;
    error?: string;
}

/**
 * 执行传输
 * 首选 rsync（增量+进度），失败或不可用时回退到 scp
 */
export async function transferFile(
    task: TransferTask,
    progress: vscode.Progress<{ message?: string; increment?: number }>,
    token: vscode.CancellationToken
): Promise<TransferResult> {
    const rsyncAvailable = await checkCommand('rsync');

    if (rsyncAvailable) {
        // 尝试 rsync
        const rsyncResult = await rsyncTransfer(task, progress, token);
        if (rsyncResult.success) {
            return rsyncResult;
        }
        // rsync 失败（如远端未安装）→ 回退到 scp
        if (!token.isCancellationRequested) {
            progress.report({ message: 'rsync 不可用，回退到 scp...' });
            return await scpTransfer(task, progress, token);
        }
        return rsyncResult;
    } else {
        return await scpTransfer(task, progress, token);
    }
}

/**
 * rsync 传输
 */
async function rsyncTransfer(
    task: TransferTask,
    progress: vscode.Progress<{ message?: string; increment?: number }>,
    token: vscode.CancellationToken
): Promise<TransferResult> {
    const { localPath, remoteTarget, host } = task;
    const remote = `${host.user}@${host.hostname}:${remoteTarget}`;
    const fileName = path.basename(localPath);

    const sshOpts = buildSshOptions(host).join(' ');
    const args = ['-avz', '--progress', '-e', `ssh ${sshOpts}`, localPath, remote];

    progress.report({ message: `rsync: ${fileName}` });

    return new Promise((resolve) => {
        const proc = cp.spawn('rsync', args, { stdio: ['ignore', 'pipe', 'pipe'] });

        token.onCancellationRequested(() => {
            proc.kill();
            resolve({ success: false, error: '已取消' });
        });

        let stderr = '';
        proc.stderr?.on('data', (data: Buffer) => {
            stderr += data.toString();
            // rsync --progress 输出到 stderr，尝试解析进度
            const msg = data.toString().trim();
            if (msg) {
                progress.report({ message: `rsync: ${msg.slice(0, 60)}` });
            }
        });

        proc.on('close', (code) => {
            if (code === 0) {
                resolve({ success: true });
            } else {
                resolve({ success: false, error: stderr || `rsync 退出码: ${code}` });
            }
        });

        proc.on('error', (err) => {
            resolve({ success: false, error: err.message });
        });
    });
}

/**
 * scp 传输（rsync 不可用时的备选）
 */
async function scpTransfer(
    task: TransferTask,
    progress: vscode.Progress<{ message?: string; increment?: number }>,
    token: vscode.CancellationToken
): Promise<TransferResult> {
    const { localPath, remoteTarget, host } = task;
    const remote = `${host.user}@${host.hostname}:${remoteTarget}`;
    const fileName = path.basename(localPath);

    const scpOpts = buildScpOptions(host);
    const recursive = path.extname(localPath) ? '' : '-r';
    const args = [...scpOpts, recursive, localPath, remote].filter(Boolean);

    progress.report({ message: `scp: ${fileName}` });

    return new Promise((resolve) => {
        const proc = cp.spawn('scp', args, { stdio: ['ignore', 'pipe', 'pipe'] });

        token.onCancellationRequested(() => {
            proc.kill();
            resolve({ success: false, error: '已取消' });
        });

        let stderr = '';
        proc.stderr?.on('data', (data: Buffer) => {
            stderr += data.toString();
        });

        proc.on('close', (code) => {
            if (code === 0) {
                resolve({ success: true });
            } else {
                resolve({ success: false, error: stderr || `scp 退出码: ${code}` });
            }
        });

        proc.on('error', (err) => {
            resolve({ success: false, error: err.message });
        });
    });
}

/**
 * 检查命令是否可用
 */
function checkCommand(cmd: string): Promise<boolean> {
    return new Promise((resolve) => {
        cp.execFile('which', [cmd], { timeout: 3000 }, (error) => {
            resolve(!error);
        });
    });
}
