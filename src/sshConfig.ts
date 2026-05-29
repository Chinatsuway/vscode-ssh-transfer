/**
 * SSH Config 解析模块
 * 解析 ~/.ssh/config 获取所有 Host 信息
 */

import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';
import { execFile } from 'child_process';

export interface SshHost {
    /** Host 别名（如 chinatsu） */
    alias: string;
    /** 主机名或 IP */
    hostname: string;
    /** 端口 */
    port: number;
    /** 用户名 */
    user: string;
    /** 密钥文件路径 */
    identityFile: string;
}

/**
 * 通过手动解析 ~/.ssh/config 获取所有 Host 列表
 * 只解析顶层 Host 块，不处理 Include
 */
export function parseSshConfig(configPath?: string): SshHost[] {
    const cfgPath = configPath || path.join(os.homedir(), '.ssh', 'config');
    if (!fs.existsSync(cfgPath)) {
        return [];
    }

    const content = fs.readFileSync(cfgPath, 'utf-8');
    return parseSshConfigContent(content);
}

/**
 * 解析 SSH config 文本内容
 */
export function parseSshConfigContent(content: string): SshHost[] {
    const hosts: SshHost[] = [];
    const lines = content.split('\n');

    let currentHost: Partial<SshHost> | null = null;

    // 递归展开 Include 的文件内容
    let allLines: string[] = [];
    for (const line of lines) {
        const trimmed = line.trim();
        if (trimmed.startsWith('Include ')) {
            const includePattern = trimmed.slice('Include '.length).trim();
            const expandedLines = expandInclude(includePattern);
            allLines.push(...expandedLines);
        } else {
            allLines.push(line);
        }
    }

    for (const line of allLines) {
        const trimmed = line.trim();
        if (trimmed === '' || trimmed.startsWith('#')) {
            continue;
        }

        // 匹配 "Host xxx" 或 "Host xxx yyy"
        const hostMatch = trimmed.match(/^Host\s+(.+)$/i);
        if (hostMatch) {
            // 保存上一个 Host
            if (currentHost && currentHost.alias && currentHost.hostname) {
                hosts.push(currentHost as SshHost);
            }

            // 取第一个别名作为主名称，忽略通配符
            const aliases = hostMatch[1].split(/\s+/).filter(a => !a.includes('*') && !a.includes('?'));
            const alias = aliases.length > 0 ? aliases[0] : hostMatch[1].trim();

            currentHost = {
                alias,
                hostname: alias,
                port: 22,
                user: os.userInfo().username,
                identityFile: ''
            };
            continue;
        }

        if (!currentHost) {
            continue;
        }

        const kvMatch = trimmed.match(/^\s*(\w+)\s+(.+)$/);
        if (!kvMatch) {
            continue;
        }

        const key = kvMatch[1].toLowerCase();
        const value = kvMatch[2].trim();

        switch (key) {
            case 'hostname':
                currentHost.hostname = value;
                break;
            case 'port':
                currentHost.port = parseInt(value, 10) || 22;
                break;
            case 'user':
                currentHost.user = value;
                break;
            case 'identityfile':
                // 展开 ~ 路径
                currentHost.identityFile = value.replace(/^~/, os.homedir());
                break;
        }
    }

    // 保存最后一个 Host
    if (currentHost && currentHost.alias && currentHost.hostname) {
        hosts.push(currentHost as SshHost);
    }

    return hosts;
}

/**
 * 展开 Include 指令中的文件
 */
function expandInclude(pattern: string): string[] {
    // 去掉引号
    const cleanPattern = pattern.replace(/['"]/g, '');
    // 展开主目录 ~
    const expanded = cleanPattern.replace(/^~/, os.homedir());

    // 收集匹配到的文件路径
    let matchedFiles: string[] = [];

    if (expanded.includes('*') || expanded.includes('?')) {
        // 通配符 glob 匹配
        try {
            const dir = path.dirname(expanded);
            const glob = path.basename(expanded);
            if (fs.existsSync(dir)) {
                const regex = new RegExp(
                    '^' + glob.replace(/\*/g, '.*').replace(/\?/g, '.') + '$'
                );
                matchedFiles = fs.readdirSync(dir)
                    .filter(f => regex.test(f))
                    .map(f => path.join(dir, f));
            }
        } catch {
            // 忽略错误
        }
    } else {
        // 普通文件路径直接使用
        if (fs.existsSync(expanded) && fs.statSync(expanded).isFile()) {
            matchedFiles = [expanded];
        }
    }

    // 读取所有匹配文件的内容
    const allLines: string[] = [];
    for (const filePath of matchedFiles) {
        try {
            const content = fs.readFileSync(filePath, 'utf-8');
            allLines.push(...content.split('\n'));
        } catch {
            // 忽略无法读取的文件
        }
    }
    return allLines;
}

/**
 * 通过 ssh -G 获取某个 Host 的完整解析配置
 * 这是获取解析后配置的最准确方式
 */
export async function resolveHost(alias: string): Promise<SshHost | null> {
    return new Promise((resolve) => {
        execFile('ssh', ['-G', alias], { timeout: 5000 }, (error, stdout) => {
            if (error) {
                resolve(null);
                return;
            }

            const host: Partial<SshHost> = {
                alias,
                hostname: alias,
                port: 22,
                user: os.userInfo().username,
                identityFile: ''
            };

            const lines = stdout.split('\n');
            for (const line of lines) {
                const kvMatch = line.match(/^(\w+)\s+(.+)$/);
                if (!kvMatch) continue;

                const key = kvMatch[1].toLowerCase();
                const value = kvMatch[2].trim();

                switch (key) {
                    case 'hostname':
                        host.hostname = value;
                        break;
                    case 'port':
                        host.port = parseInt(value, 10) || 22;
                        break;
                    case 'user':
                        host.user = value;
                        break;
                    case 'identityfile':
                        host.identityFile = value.replace(/^~/, os.homedir());
                        break;
                }
            }

            resolve(host as SshHost);
        });
    });
}

/**
 * 判断是否当前已连接到某个远程 SSH 主机
 */
export function getCurrentRemoteAuthority(): string | undefined {
    // vscode.env.remoteName 在 SSH 远程窗口中是 'ssh-remote'
    // 但 extension 只运行在本地 UI 侧，所以无法直接获取 remoteAuthority
    // 这里返回 undefined，由调用方处理
    return undefined;
}

/**
 * 构建 SSH 连接选项（供 ssh 命令使用）
 */
export function buildSshOptions(host: SshHost): string[] {
    const opts: string[] = [];
    opts.push('-p', String(host.port));
    if (host.identityFile) {
        opts.push('-i', host.identityFile);
    }
    // 禁用严格主机密钥检查（首次连接用，可在设置中开关）
    opts.push('-o', 'StrictHostKeyChecking=accept-new');
    opts.push('-o', 'ConnectTimeout=10');
    return opts;
}

/**
 * 构建 SCP 连接选项（scp 用 -P 表示端口）
 */
export function buildScpOptions(host: SshHost): string[] {
    const opts: string[] = [];
    opts.push('-P', String(host.port));
    if (host.identityFile) {
        opts.push('-i', host.identityFile);
    }
    opts.push('-o', 'StrictHostKeyChecking=accept-new');
    opts.push('-o', 'ConnectTimeout=10');
    return opts;
}
