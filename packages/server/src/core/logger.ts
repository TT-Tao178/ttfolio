/** 日志（C-40 / LOG-1..5）：pino 双写（滚动文件 + stdout），不记录内容与敏感值。 */
import pino from 'pino';
import { statSync, renameSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';

const MAX_FILE_BYTES = 10 * 1024 * 1024;
const KEEP_ROTATIONS = 7;

/** 启动时如超过 10MB 则滚动（.1 最新，编号越大越旧）。运行期由定时任务再检查。 */
export function rotateLogIfNeeded(logFile: string): void {
  try {
    if (statSync(logFile).size < MAX_FILE_BYTES) return;
    const oldest = `${logFile}.${KEEP_ROTATIONS}`;
    try {
      if (statSync(oldest).isFile()) unlinkSync(oldest);
    } catch {
      /* 不存在则跳过 */
    }
    for (let i = KEEP_ROTATIONS - 1; i >= 1; i--) {
      const from = `${logFile}.${i}`;
      const to = `${logFile}.${i + 1}`;
      try {
        if (statSync(from).isFile()) renameSync(from, to);
      } catch {
        /* 不存在则跳过 */
      }
    }
    renameSync(logFile, `${logFile}.1`);
  } catch {
    /* 首个日志文件可能不存在 */
  }
}

/**
 * 打包版（Windows GUI 子系统）没有控制台：往 stdout 写会 EPIPE。
 * pino 的 stdout 分支是 fire-and-forget，这个错误会变成未捕获异常，
 * 直接弹「A JavaScript error occurred in the main process」把应用顶掉。
 * 挂一个 error 监听吸收掉即可——终端运行（dev / CLI）时日志照常输出。
 */
function stdoutSafe(): NodeJS.WritableStream {
  if (process.stdout.listenerCount('error') === 0) process.stdout.on('error', () => {});
  return process.stdout;
}

export function createLogger(logDir: string, level = 'info'): pino.Logger {
  const logFile = join(logDir, 'ttfolio.log');
  rotateLogIfNeeded(logFile);
  const dest = pino.destination({ dest: logFile, append: true, sync: false, mkdir: true });
  /**
   * 落盘失败（ENOENT / ENOSPC / 目录被清掉）不能变成未捕获异常：
   * 日志是旁路能力，它坏了不该让进程崩，也不该把测试文件判成失败。
   * 之前测试并发跑时，"临时目录已删、pino 还在异步 flush" 会抛 ENOENT，
   * vitest 记成 unhandled error → 整个测试文件 failed（用例本身全绿）。
   */
  dest.on('error', () => {
    /* 忽略：stdout 那一路仍然可用 */
  });
  return pino(
    { level, base: undefined },
    pino.multistream([
      { stream: dest },
      {
        stream: stdoutSafe(),
        level: (['error', 'warn', 'info', 'debug'].includes(level) ? level : 'info') as pino.Level,
      },
    ]),
  );
}

export type Logger = pino.Logger;
