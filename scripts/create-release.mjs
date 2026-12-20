/**
 * GitHub Release 页创建/更新工具。
 *
 * 用法（在 push main 与 tag 之后执行）：
 *   node scripts/create-release.mjs 0.4.7 "文件树多选 / 图片右栏预览"
 *   node scripts/create-release.mjs 0.4.7 "文件树多选 / 图片右栏预览" --body-file <按模板写好的正文.md>
 * 如需代理，设置环境变量 HTTPS_PROXY / https_proxy（curl 会一并使用）。
 *
 * 行为：
 * - 正文：给了 --body-file 就用文件内容（维护者按 docs/release-notes-template.md 写好的完整正文；
 *   临时文件不入库）；否则取仓库 CHANGELOG.md 中对应版本小节，做三件重排：
 *   ① 去掉「## 版本（日期）」头行（Release 标题已含版本）；② `### 小节` 升为
 *   `## 小节`（对齐 0.4.2 之前的页面样式）；③ CHANGELOG 的 110 字符硬换行按
 *   中文直连/英文补空格合并成整行。
 * - 横幅只属于最新版本：正文开头强制置顶仓库横幅（docs/images/banner.svg），同时把**其他所有
 *   Release** 正文里的横幅行去掉——旧版本页不再带横幅（规范见 docs/release-notes-template.md）。
 * - 标题 = `v<版本> · <要点>`（对齐既有页面样式）。
 * - 幂等：该 tag 已有 Release 则 PATCH 更新，没有则 POST 创建；旧版本横幅清理同样幂等。
 * - 认证 token 取自凭据管理器（git credential fill），请求走系统 curl.exe
 *   （Schannel 证书库，规避 Node fetch 在受限网络的 TLS 中间人问题）；
 *   设置 https_proxy 环境变量时 curl 一并走代理。
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const argv = process.argv.slice(2);
const bodyFileIdx = argv.indexOf('--body-file');
const bodyFile = bodyFileIdx >= 0 ? argv[bodyFileIdx + 1] : undefined;
if (bodyFileIdx >= 0) argv.splice(bodyFileIdx, 2);
const [version, title] = argv;
if (version === undefined || title === undefined || version === '' || title === '') {
  console.error(
    '用法：node scripts/create-release.mjs <版本如 0.4.7> "<标题要点如 文件树多选 / 图片右栏预览>" [--body-file <正文.md>]',
  );
  process.exit(1);
}
if (bodyFileIdx >= 0 && (bodyFile === undefined || bodyFile === '')) {
  console.error('--body-file 后缺少正文文件路径');
  process.exit(1);
}

/** 仓库横幅地址（docs/images/banner.svg 的 raw 直链）与横幅行匹配（旧版本 alt 里是各自版本号）。 */
const BANNER_URL = 'https://raw.githubusercontent.com/TT-Tao178/ttfolio/main/docs/images/banner.svg';
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const BANNER_LINE_RE = new RegExp(`^!\\[ttFolio[^\\]\\r\\n]*\\]\\(${escapeRe(BANNER_URL)}\\)\\s*$`);

/** 去掉正文里的所有横幅行（连同因此落在正文最前面的空行）。 */
function stripBanner(text) {
  return text
    .replace(/\r\n/g, '\n')
    .split('\n')
    .filter((l) => !BANNER_LINE_RE.test(l))
    .join('\n')
    .replace(/^\n+/, '')
    .trimEnd();
}

/** 横幅置顶：先清掉正文里已有的横幅行（不管写在哪儿、alt 写的什么版本），再在开头放当前版本横幅。 */
function withBanner(text, v) {
  return `![ttFolio v${v}](${BANNER_URL})\n\n${stripBanner(text)}\n`;
}

// ---- 正文来源：--body-file 优先，否则从 CHANGELOG.md 抽取并重排 ----
let rawBody;
if (bodyFile !== undefined) {
  rawBody = fs.readFileSync(path.resolve(process.cwd(), bodyFile), 'utf8').replace(/\r\n/g, '\n').trim();
  if (rawBody === '') {
    console.error(`正文文件为空：${bodyFile}`);
    process.exit(1);
  }
} else {
  const changelog = fs.readFileSync(path.resolve(process.cwd(), 'CHANGELOG.md'), 'utf8');
  // CHANGELOG 在 Windows 上是 CRLF：正则必须容忍 \r，否则整段匹配失败（0.6.9 首发踩到）
  const sectionRe = new RegExp(
    `## ${version.replace(/\./g, '\\.')}（[^）]*）\r?\n([\\s\\S]*?)(?=\r?\n## |\r?\n*$)`,
  );
  const m = changelog.match(sectionRe);
  if (m === null) {
    console.error(`CHANGELOG.md 中未找到 ${version} 小节`);
    process.exit(1);
  }
  rawBody = unwrap(m[1]).replace(/^### /gm, '## ').trim();
}

function unwrap(text) {
  let inCode = false;
  return text
    .split('\n')
    .map((l) => l.trimEnd())
    .reduce((acc, line) => {
      if (line.startsWith('```')) inCode = !inCode;
      // 代码块内保持原样（缩进是语义）；普通文本的列表续行缩进在合并时去掉
      const normalized = inCode ? line : line.trim();
      if (
        normalized === '' ||
        (!inCode &&
          (normalized.startsWith('#') ||
            normalized.startsWith('- ') ||
            normalized.startsWith('  - ') ||
            normalized.startsWith('>')))
      ) {
        acc.push(normalized);
        return acc;
      }
      const prev = acc[acc.length - 1];
      if (prev === undefined || prev === '' || prev.startsWith('#')) {
        acc.push(normalized);
        return acc;
      }
      // 续行：中文直连；前尾与行首都是 ASCII 字母数字时补一个空格
      const joiner = /[A-Za-z0-9]$/.test(prev) && /^[A-Za-z0-9]/.test(normalized) ? ' ' : '';
      acc[acc.length - 1] = prev + joiner + normalized;
      return acc;
    }, [])
    .join('\n');
}

const body = withBanner(rawBody, version);

// ---- token 与请求 ----
const cred = spawnSync('git', ['credential', 'fill'], {
  input: 'protocol=https\nhost=github.com\n\n',
  encoding: 'utf8',
});
const tokenLine = (cred.stdout ?? '').split('\n').find((l) => l.startsWith('password='));
if (tokenLine === undefined) {
  console.error('git credential fill 未取得 token');
  process.exit(1);
}
const token = tokenLine.slice('password='.length).trim();

const proxy = process.env['https_proxy'] ?? process.env['HTTPS_PROXY'] ?? '';
const proxyArgs = proxy !== '' ? ['-x', proxy] : [];

function api(method, url, payload, fileKey = version) {
  const args = [
    '-s',
    '-w',
    '\n%{http_code}',
    '-X',
    method,
    '-H',
    `Authorization: Bearer ${token}`,
    '-H',
    'Accept: application/vnd.github+json',
    '-H',
    'Content-Type: application/json',
    ...proxyArgs,
  ];
  if (payload !== undefined) {
    const file = path.join(process.cwd(), '.tmp-test', `release-${fileKey}-payload.json`);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(payload), 'utf8');
    args.push('--data-binary', `@${file}`);
  }
  args.push(url);
  const res = spawnSync('curl.exe', args, { encoding: 'utf8', maxBuffer: 10 * 1024 * 1024 });
  const out = (res.stdout ?? '').split('\n');
  const code = Number.parseInt(out[out.length - 1] ?? '0', 10);
  let json = {};
  try {
    json = JSON.parse(out.slice(0, -1).join('\n'));
  } catch {
    json = {};
  }
  return { code, json };
}

/** 横幅只属于最新版本：把除 currentTag 以外所有 Release 正文里的横幅行去掉（幂等）。 */
function stripBannerFromOlderReleases(currentTag) {
  let page = 1;
  const releases = [];
  for (;;) {
    const r = api(
      'GET',
      `https://api.github.com/repos/TT-Tao178/ttfolio/releases?per_page=100&page=${page}`,
      undefined,
      `list-${page}`,
    );
    if (r.code !== 200 || !Array.isArray(r.json)) {
      console.error(`列出 Release 失败（http ${r.code}），旧版本横幅未能清理`);
      return false;
    }
    releases.push(...r.json);
    if (r.json.length < 100) break;
    page += 1;
  }
  let ok = true;
  for (const rel of releases) {
    if (rel.tag_name === currentTag || typeof rel.body !== 'string') continue;
    if (!rel.body.split(/\r?\n/).some((l) => BANNER_LINE_RE.test(l.trimEnd()))) continue;
    const cleaned = `${stripBanner(rel.body)}\n`;
    const r = api(
      'PATCH',
      `https://api.github.com/repos/TT-Tao178/ttfolio/releases/${rel.id}`,
      { body: cleaned },
      `strip-${rel.id}`,
    );
    if (r.code === 200) console.log(`已移除旧版本横幅：${rel.tag_name}`);
    else {
      ok = false;
      console.error(`移除旧版本横幅失败：${rel.tag_name}（http ${r.code}）`);
    }
  }
  return ok;
}

const tag = `v${version}`;
const name = `${tag} · ${title}`;
const payload = { tag_name: tag, target_commitish: 'main', name, body };

// 幂等：先查该 tag 是否已有 Release
const found = api('GET', `https://api.github.com/repos/TT-Tao178/ttfolio/releases/tags/${tag}`);
let releaseOk = false;
if (found.code === 200 && typeof found.json.id === 'number') {
  const r = api('PATCH', `https://api.github.com/repos/TT-Tao178/ttfolio/releases/${found.json.id}`, payload);
  console.log('http', r.code, 'PATCH', r.json.html_url ?? JSON.stringify(r.json).slice(0, 200));
  releaseOk = r.code === 200;
  if (releaseOk) console.log(`横幅已置顶：${tag}`);
} else {
  const r = api('POST', 'https://api.github.com/repos/TT-Tao178/ttfolio/releases', payload);
  console.log('http', r.code, 'POST', r.json.html_url ?? JSON.stringify(r.json).slice(0, 200));
  releaseOk = r.code === 201;
  if (releaseOk) {
    console.log(`横幅已置顶：${tag}`);
    console.log(`下一步：上传安装包后跑体检\n` + `  node scripts/verify-release.mjs ${version} --wait 600`);
  }
}
if (!releaseOk) process.exit(1);
const strippedOk = stripBannerFromOlderReleases(tag);
process.exit(strippedOk ? 0 : 1);
