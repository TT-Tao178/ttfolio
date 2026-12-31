/**
 * 媒体元数据探测（T-168）：ffprobe 读时长/尺寸/音轨/动图，ffmpeg 抽首帧封面（poster）。
 *
 * 约定：
 * - 本机缺 ffprobe / ffmpeg（或未在 PATH）时不报错：字段留空（null）并回报缺失清单，
 *   调用方照常写索引，媒体页按「未知 = 不自动预览」降级。
 * - poster 写数据目录 thumbs/<projectId>/<sha1(relPath)>@poster.jpg（绝不写项目目录）。
 * - 失效键 = sha1(relPath|mtime|size)：键未变且文件仍在就直接复用，不重复抽帧。
 * - 单次分析有总预算（默认 30s，TTFOLIO_MEDIA_PROBE_BUDGET_MS 可覆盖），超出后剩余条目
 *   保持未探测（probed_at 为空），下次分析或启动回填继续。
 */
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { closeSync, existsSync, mkdirSync, openSync, readSync, renameSync, rmSync, statSync } from 'node:fs';
import path from 'node:path';
import type Database from 'better-sqlite3';
import type { MediaKind } from '@ttfolio/shared';
import { posterKeyOf, posterName, projectThumbDir } from './thumbs.js';
import { logActivity } from '../db/repo/metaRepo.js';

const DEFAULT_BUDGET_MS = 30_000;
const PROBE_TIMEOUT_MS = 4_000;
const POSTER_TIMEOUT_MS = 8_000;
const DEFAULT_CONCURRENCY = 2;

interface MediaTools {
  ffprobe: string | null;
  ffmpeg: string | null;
}

let cachedTools: MediaTools | null = null;

function runTool(file: string, args: string[], timeoutMs: number): Promise<{ ok: boolean; stdout: string }> {
  return new Promise((resolve) => {
    execFile(
      file,
      args,
      { timeout: timeoutMs, windowsHide: true, maxBuffer: 4 * 1024 * 1024 },
      (err, stdout) => {
        resolve({ ok: err === null, stdout: typeof stdout === 'string' ? stdout : String(stdout ?? '') });
      },
    );
  });
}

/** 探测本机可用的 ffprobe / ffmpeg（进程内缓存；TTFOLIO_FFPROBE / TTFOLIO_FFMPEG 可指绝对路径）。 */
export async function detectMediaTools(): Promise<MediaTools> {
  if (cachedTools !== null) return cachedTools;
  const probeBin = process.env['TTFOLIO_FFPROBE'] ?? 'ffprobe';
  const convertBin = process.env['TTFOLIO_FFMPEG'] ?? 'ffmpeg';
  const [probe, convert] = await Promise.all([
    runTool(probeBin, ['-version'], 2500).then((r) => (r.ok ? probeBin : null)),
    runTool(convertBin, ['-version'], 2500).then((r) => (r.ok ? convertBin : null)),
  ]);
  cachedTools = { ffprobe: probe, ffmpeg: convert };
  return cachedTools;
}

/** 测试用：清空工具探测缓存（模拟缺 ffmpeg / 切换环境变量）。 */
export function resetMediaToolsCache(): void {
  cachedTools = null;
}

export interface MediaProbeFill {
  w: number | null;
  h: number | null;
  durationMs: number | null;
  hasAudio: boolean | null;
  animated: boolean | null;
  poster: string | null;
  posterKey: string | null;
  probedAt: string | null;
}

export interface ProbeTarget {
  rel: string;
  kind: MediaKind;
  bytes: number;
  mtime: string | null;
}

/** 动图扩展名（gif / webp：是否真的动图还要看字节嗅探或 ffprobe）。 */
export function isAnimExt(relPath: string): boolean {
  const lower = relPath.toLowerCase();
  return lower.endsWith('.gif') || lower.endsWith('.webp');
}

/** 字节嗅探动图：gif 数图形控制扩展（≥2 帧）；webp 看 RIFF 容器里有没有 ANIM 块。 */
export function sniffAnimated(absPath: string): boolean | null {
  const lower = absPath.toLowerCase();
  const isGif = lower.endsWith('.gif');
  const isWebp = lower.endsWith('.webp');
  if (!isGif && !isWebp) return null;
  let fd: number;
  try {
    fd = openSync(absPath, 'r');
  } catch {
    return null;
  }
  try {
    const size = Math.min(statSync(absPath).size, 1024 * 1024);
    const buf = Buffer.alloc(size);
    const read = readSync(fd, buf, 0, size, 0);
    if (read < 6) return null;
    if (isGif) {
      const head = buf.toString('latin1', 0, 6);
      if (head !== 'GIF87a' && head !== 'GIF89a') return false;
      // 每个动画帧前有 Graphic Control Extension（21 F9 04）；单帧静态 gif 只有 1 个或没有
      let frames = 0;
      for (let i = 0; i + 2 < read; i += 1) {
        if (buf[i] === 0x21 && buf[i + 1] === 0xf9) {
          frames += 1;
          if (frames >= 2) return true;
        }
      }
      return false;
    }
    if (buf.toString('latin1', 0, 4) !== 'RIFF' || buf.toString('latin1', 8, 12) !== 'WEBP') return false;
    return buf.toString('latin1', 0, Math.min(read, 4096)).includes('ANIM');
  } catch {
    return null;
  } finally {
    closeSync(fd);
  }
}

interface FfprobeStream {
  codec_type?: string;
  width?: number;
  height?: number;
  duration?: string;
  nb_frames?: string;
}

interface FfprobeJson {
  format?: { duration?: string };
  streams?: FfprobeStream[];
}

function toPositiveNumber(v: unknown): number | null {
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) && n > 0 ? n : null;
}

interface Probed {
  w: number | null;
  h: number | null;
  durationMs: number | null;
  hasAudio: boolean | null;
  animated: boolean | null;
}

async function probeWithFfprobe(
  ffprobe: string,
  absPath: string,
  kind: MediaKind,
  animatedSniff: boolean | null,
): Promise<Probed> {
  const r = await runTool(
    ffprobe,
    ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', absPath],
    PROBE_TIMEOUT_MS,
  );
  const out: Probed = {
    w: null,
    h: null,
    durationMs: null,
    hasAudio: kind === 'video' || kind === 'audio' ? null : kind === 'image' ? false : null,
    animated: animatedSniff,
  };
  if (!r.ok || r.stdout.trim() === '') return out;
  let json: FfprobeJson;
  try {
    json = JSON.parse(r.stdout) as FfprobeJson;
  } catch {
    return out;
  }
  const streams = Array.isArray(json.streams) ? json.streams : [];
  const videoStream = streams.find((s) => s.codec_type === 'video');
  const audioStream = streams.find((s) => s.codec_type === 'audio');
  if (videoStream !== undefined) {
    out.w = toPositiveNumber(videoStream.width);
    out.h = toPositiveNumber(videoStream.height);
  }
  if (kind === 'video' || kind === 'audio') out.hasAudio = audioStream !== undefined;
  const seconds =
    toPositiveNumber(json.format?.duration) ??
    toPositiveNumber(videoStream?.duration) ??
    toPositiveNumber(audioStream?.duration);
  if (seconds !== null) out.durationMs = Math.round(seconds * 1000);
  if (kind === 'image' && isAnimExt(absPath)) {
    if (out.animated === null) {
      const frames = toPositiveNumber(videoStream?.nb_frames);
      out.animated = (frames !== null && frames > 1) || (out.durationMs !== null && out.durationMs > 100);
    }
  }
  return out;
}

/** 抽首帧封面（视频 / 动图）；成功返回文件名，失败返回 null（调用方回退缩略图或图标）。 */
async function ensurePoster(
  ffmpeg: string,
  projectId: string,
  thumbsDir: string,
  absPath: string,
  relPath: string,
  key: string,
  oldKey: string | null | undefined,
): Promise<string | null> {
  const name = posterName(relPath);
  const dir = projectThumbDir(thumbsDir, projectId);
  const full = path.join(dir, name);
  if (oldKey === key && existsSync(full)) return name;
  try {
    mkdirSync(dir, { recursive: true });
    const tmp = path.join(dir, `${name}.tmp-${process.pid}.jpg`);
    const r = await runTool(
      ffmpeg,
      [
        '-v',
        'error',
        '-y',
        '-ss',
        '0',
        '-i',
        absPath,
        '-frames:v',
        '1',
        '-vf',
        "scale='min(640,iw)':-2",
        '-q:v',
        '4',
        '-f',
        'image2',
        tmp,
      ],
      POSTER_TIMEOUT_MS,
    );
    if (!r.ok || !existsSync(tmp)) {
      rmSync(tmp, { force: true });
      return null;
    }
    const st = statSync(tmp);
    if (st.size === 0) {
      rmSync(tmp, { force: true });
      return null;
    }
    renameSync(tmp, full);
    return name;
  } catch {
    return null;
  }
}

export interface FillResult {
  fills: Map<string, MediaProbeFill>;
  missingTools: string[];
}

function defaultFill(): MediaProbeFill {
  return {
    w: null,
    h: null,
    durationMs: null,
    hasAudio: null,
    animated: null,
    poster: null,
    posterKey: null,
    probedAt: null,
  };
}

/**
 * 批量探测媒体条目（并发 2，总预算内；预算用尽或取消即停，剩余条目保持未探测）。
 * 只处理 video/audio 以及 gif/webp 图片；其余图片直接跳过（不浪费进程）。
 */
export async function fillMediaMetadata(
  projectDir: string,
  projectId: string,
  thumbsDir: string | null,
  entries: ProbeTarget[],
  oldPosterKeys: Map<string, string | null>,
  opts?: {
    budgetMs?: number;
    concurrency?: number;
    checkCancelled?: () => void;
  },
): Promise<FillResult> {
  const targets = entries.filter((e) => e.kind !== 'image' || isAnimExt(e.rel));
  const fills = new Map<string, MediaProbeFill>();
  if (targets.length === 0) return { fills, missingTools: [] };

  const tools = await detectMediaTools();
  const missingTools: string[] = [];
  if (tools.ffprobe === null) missingTools.push('ffprobe');
  if (tools.ffmpeg === null) missingTools.push('ffmpeg');
  if (tools.ffprobe === null && tools.ffmpeg === null) return { fills, missingTools };

  const budgetMs =
    opts?.budgetMs ??
    (Number(process.env['TTFOLIO_MEDIA_PROBE_BUDGET_MS']) > 0
      ? Number(process.env['TTFOLIO_MEDIA_PROBE_BUDGET_MS'])
      : DEFAULT_BUDGET_MS);
  const concurrency = Math.max(1, opts?.concurrency ?? DEFAULT_CONCURRENCY);
  const startedAt = Date.now();
  let cursor = 0;
  let stopped = false;

  const worker = async (): Promise<void> => {
    for (;;) {
      if (stopped) return;
      if (Date.now() - startedAt > budgetMs) {
        stopped = true;
        return;
      }
      const idx = cursor;
      cursor += 1;
      const target = targets[idx];
      if (target === undefined) return;
      try {
        opts?.checkCancelled?.();
      } catch {
        stopped = true;
        return;
      }
      const absPath = path.join(projectDir, target.rel.split('/').join(path.sep));
      if (!existsSync(absPath)) continue;
      const fill = defaultFill();
      const sniff = isAnimExt(target.rel) ? sniffAnimated(absPath) : null;
      if (tools.ffprobe !== null) {
        const p = await probeWithFfprobe(tools.ffprobe, absPath, target.kind, sniff);
        fill.w = p.w;
        fill.h = p.h;
        fill.durationMs = p.durationMs;
        fill.hasAudio = p.hasAudio;
        fill.animated = p.animated;
      } else if (target.kind === 'image') {
        fill.animated = sniff;
      }
      fill.probedAt = new Date().toISOString();
      const wantsPoster =
        tools.ffmpeg !== null &&
        thumbsDir !== null &&
        (target.kind === 'video' || (target.kind === 'image' && fill.animated === true));
      if (wantsPoster && tools.ffmpeg !== null && thumbsDir !== null) {
        const key = posterKeyOf(target.rel, target.mtime, target.bytes);
        fill.posterKey = key;
        fill.poster = await ensurePoster(
          tools.ffmpeg,
          projectId,
          thumbsDir,
          absPath,
          target.rel,
          key,
          oldPosterKeys.get(target.rel),
        );
      }
      fills.set(target.rel, fill);
    }
  };

  await Promise.all(Array.from({ length: Math.min(concurrency, targets.length) }, () => worker()));
  return { fills, missingTools };
}

interface BackfillRow {
  path: string;
  kind: string;
  bytes: number;
  mtime: string | null;
  poster_key: string | null;
}

/**
 * 旧库启动回填（T-168）：只补 probed_at 为空且需要探测的媒体行（视频/音频/动图）。
 * 失败或不支持的文件同样写 probed_at，避免每次启动重复尝试；缺工具时不写时间（装好后可补）。
 */
export async function backfillProjectMedia(
  db: Database.Database,
  project: { id: string; dirPath: string },
  thumbsDir: string,
): Promise<number> {
  let rows: BackfillRow[];
  try {
    rows = db
      .prepare<[string], BackfillRow>(
        `SELECT path, kind, bytes, mtime, poster_key FROM media_files
         WHERE project_id = ? AND probed_at IS NULL
           AND (kind IN ('video','audio') OR (kind = 'image' AND (lower(path) LIKE '%.gif' OR lower(path) LIKE '%.webp')))`,
      )
      .all(project.id);
  } catch {
    return 0;
  }
  if (rows.length === 0) return 0;
  const oldPosterKeys = new Map<string, string | null>();
  for (const r of rows) oldPosterKeys.set(r.path, r.poster_key);
  const { fills, missingTools } = await fillMediaMetadata(
    project.dirPath,
    project.id,
    thumbsDir,
    rows.map((r) => ({ rel: r.path, kind: r.kind as MediaKind, bytes: r.bytes, mtime: r.mtime })),
    oldPosterKeys,
  );
  if (missingTools.length > 0 && fills.size === 0) return 0;
  const upd = db.prepare(
    `UPDATE media_files SET
       w = COALESCE(?, w), h = COALESCE(?, h), duration_ms = COALESCE(?, duration_ms),
       has_audio = COALESCE(?, has_audio), animated = COALESCE(?, animated),
       poster = COALESCE(?, poster), poster_key = COALESCE(?, poster_key), probed_at = ?
     WHERE project_id = ? AND path = ?`,
  );
  let updated = 0;
  const tx = db.transaction(() => {
    for (const [rel, f] of fills) {
      upd.run(
        f.w,
        f.h,
        f.durationMs,
        f.hasAudio === null ? null : f.hasAudio ? 1 : 0,
        f.animated === null ? null : f.animated ? 1 : 0,
        f.poster,
        f.posterKey,
        f.probedAt,
        project.id,
        rel,
      );
      updated += 1;
    }
  });
  try {
    tx();
    if (updated > 0) {
      logActivity(db, {
        kind: 'media.probe.backfill',
        level: 'L1',
        projectId: project.id,
        detail: { updated, missingTools },
      });
    }
  } catch {
    /* 回填失败不影响启动 */
  }
  return updated;
}

/** 供测试与诊断：检查海报文件是否已在缩略图目录。 */
export function posterFileExists(thumbsDir: string, projectId: string, poster: string): boolean {
  return existsSync(path.join(projectThumbDir(thumbsDir, projectId), poster));
}

/** 与 thumbs.posterName 同源（测试对照用）。 */
export function posterNameFor(relPath: string): string {
  return posterName(relPath);
}

/** 与 thumbs.posterKeyOf 同源（测试对照用）。 */
export function posterKeyFor(relPath: string, mtime: string | null, size: number): string {
  return createHash('sha1')
    .update(`${relPath}|${mtime ?? ''}|${size}`)
    .digest('hex');
}
