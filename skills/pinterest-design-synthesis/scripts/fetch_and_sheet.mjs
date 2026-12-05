#!/usr/bin/env node
/**
 * fetch_and_sheet.mjs
 * Queries bardiavam/pinterest-mcp via MCP stdio across cross-disciplinary
 * queries (100+ unique pins), downloads images, and generates numbered visual
 * contact sheets (HTML + PNG if Chromium is available) for fast design culling.
 */

import { spawn } from 'child_process';
import fs from 'fs';
import path from 'path';
import os from 'os';

function parseArgs(argv) {
  const args = {
    out: './pinterest-refs',
    limit: 22,
    queries: [],
    mcpCli: path.join(os.homedir(), '.mcp', 'pinterest-mcp', 'dist', 'cli.js'),
    perSheet: 25,
    renderPng: true,
  };

  for (let i = 2; i < argv.length; i += 1) {
    const k = argv[i];
    const v = argv[i + 1];
    if (k === '--out' && v) { args.out = v; i += 1; }
    else if (k === '--limit' && v) { args.limit = Number(v); i += 1; }
    else if (k === '--queries' && v) {
      args.queries = v.split('|').map((s) => s.trim()).filter(Boolean);
      i += 1;
    } else if (k === '--mcp-cli' && v) { args.mcpCli = v; i += 1; }
    else if (k === '--per-sheet' && v) { args.perSheet = Number(v); i += 1; }
    else if (k === '--no-png') { args.renderPng = false; }
  }

  if (!args.queries.length) {
    throw new Error('Provide --queries "q1|q2|q3|q4|q5"');
  }
  return args;
}

function findChromium() {
  const candidates = [];
  const pwRoot = path.join(os.homedir(), 'AppData', 'Local', 'ms-playwright');
  if (fs.existsSync(pwRoot)) {
    for (const entry of fs.readdirSync(pwRoot).sort().reverse()) {
      if (!entry.startsWith('chromium-')) continue;
      for (const rel of ['chrome-win64/chrome.exe', 'chrome-win/chrome.exe', 'chrome-linux/chrome']) {
        const p = path.join(pwRoot, entry, rel);
        if (fs.existsSync(p)) candidates.push(p);
      }
    }
  }
  for (const p of [
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    '/usr/bin/chromium',
    '/usr/bin/google-chrome',
  ]) {
    if (fs.existsSync(p)) candidates.push(p);
  }
  return candidates[0] || null;
}

async function runMcpBulkSearch({ mcpCli, queries, limit, downloadsDir }) {
  const proc = spawn('node', [mcpCli], { stdio: ['pipe', 'pipe', 'pipe'] });
  let buf = '';
  let nextId = 1;
  const pending = new Map();

  proc.stdout.on('data', (chunk) => {
    buf += chunk.toString('utf8');
    let nl;
    while ((nl = buf.indexOf('\n')) !== -1) {
      const line = buf.slice(0, nl).trim();
      buf = buf.slice(nl + 1);
      if (!line) continue;
      try {
        const msg = JSON.parse(line);
        if (msg.id && pending.has(msg.id)) {
          const { resolve, reject } = pending.get(msg.id);
          pending.delete(msg.id);
          if (msg.error) reject(new Error(msg.error.message || JSON.stringify(msg.error)));
          else resolve(msg.result);
        }
      } catch {}
    }
  });

  function call(method, params = {}) {
    return new Promise((resolve, reject) => {
      const id = nextId++;
      pending.set(id, { resolve, reject });
      proc.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
    });
  }

  try {
    await call('initialize', {
      protocolVersion: '2024-11-05',
      capabilities: {},
      clientInfo: { name: 'pinterest-design-synthesis', version: '1.0.0' },
    });
    proc.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n');

    const res = await call('tools/call', {
      name: 'bulk_search_pins',
      arguments: {
        queries,
        limit_per_query: limit,
        download_dir: downloadsDir,
        max_downloads: queries.length * limit,
      },
    });
    const text = res?.content?.map((c) => c.text).join('\n') || '{}';
    return JSON.parse(text);
  } finally {
    proc.kill();
  }
}

function buildContactSheetHtml(items, sheetIndex, totalSheets, downloadsDir) {
  const cards = items
    .map((item) => {
      const fileUri = 'file:///' + path.join(downloadsDir, item.file).replace(/\\/g, '/');
      const title = (item.title || item.query || '').replace(/[<>&"]/g, '').slice(0, 42);
      return `
        <figure class="cell">
          <div class="thumb-wrap">
            <img src="${fileUri}" alt="" />
            <span class="idx">#${String(item.idx).padStart(3, '0')}</span>
          </div>
          <figcaption>
            <span class="cat">${item.queryIndex + 1}</span>
            <span class="meta">${title || item.id.slice(0, 12)}</span>
          </figcaption>
        </figure>`;
    })
    .join('\n');

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body { background: #141414; color: #f2f2ef; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; padding: 20px; width: 1400px; }
  header { display: flex; justify-content: space-between; align-items: baseline; padding-bottom: 14px; margin-bottom: 16px; border-bottom: 1px solid #2e2e2e; }
  header h1 { font-size: 16px; font-weight: 600; letter-spacing: 0.04em; }
  header span { font-size: 12px; color: #a0a09c; }
  .grid { display: grid; grid-template-columns: repeat(5, 1fr); gap: 14px; }
  .cell { background: #1c1c1c; border: 1px solid #2c2c2c; overflow: hidden; }
  .thumb-wrap { position: relative; aspect-ratio: 4 / 3; background: #0e0e0e; overflow: hidden; }
  .thumb-wrap img { width: 100%; height: 100%; object-fit: cover; display: block; }
  .idx { position: absolute; top: 6px; left: 6px; background: rgba(14,14,14,0.88); color: #fff; font-size: 11px; font-weight: 700; padding: 2px 6px; border: 1px solid rgba(255,255,255,0.2); }
  figcaption { display: flex; align-items: center; gap: 6px; padding: 7px 8px; font-size: 11px; color: #c8c8c4; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .cat { background: #d9381e; color: #fff; font-weight: 700; padding: 1px 5px; flex-shrink: 0; }
  .meta { overflow: hidden; text-overflow: ellipsis; }
</style>
</head>
<body>
  <header>
    <h1>PINTEREST CONTACT SHEET ${sheetIndex} / ${totalSheets}</h1>
    <span>Items #${String(items[0].idx).padStart(3, '0')} to #${String(items[items.length - 1].idx).padStart(3, '0')}</span>
  </header>
  <div class="grid">${cards}</div>
</body>
</html>`;
}

async function renderSheetPngs(chromePath, htmlFiles) {
  for (const htmlPath of htmlFiles) {
    const pngPath = htmlPath.replace(/\.html$/, '.png');
    await new Promise((resolve, reject) => {
      const p = spawn(chromePath, [
        '--headless=new',
        '--disable-gpu',
        '--no-sandbox',
        '--allow-file-access-from-files',
        '--window-size=1400,1260',
        `--screenshot=${pngPath}`,
        'file:///' + htmlPath.replace(/\\/g, '/'),
      ], { stdio: 'ignore' });
      p.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(`chrome exit ${code}`))));
    });
  }
}

async function main() {
  const args = parseArgs(process.argv);
  const outDir = path.resolve(args.out);
  const downloadsDir = path.join(outDir, 'downloads');
  fs.mkdirSync(downloadsDir, { recursive: true });

  const result = await runMcpBulkSearch({
    mcpCli: args.mcpCli,
    queries: args.queries,
    limit: args.limit,
    downloadsDir,
  });

  const downloadedFiles = fs.readdirSync(downloadsDir).filter((f) => /\.(jpg|jpeg|png|webp)$/i.test(f));
  const queryLookup = new Map();
  if (Array.isArray(result.perQuery)) {
    result.perQuery.forEach((q, idx) => queryLookup.set(q.query, idx));
  }

  const catalog = [];
  let counter = 1;
  for (const pin of result.pins || []) {
    if (pin.isVideo) continue;
    const prefix = String(pin.id || '').slice(0, 20);
    const file = downloadedFiles.find((f) => f.startsWith(prefix));
    if (!file) continue;
    const queryStr = pin.query || args.queries[0];
    catalog.push({
      idx: counter++,
      id: pin.id,
      file,
      title: pin.title || '',
      description: pin.description || '',
      width: pin.width || 0,
      height: pin.height || 0,
      dominantColor: pin.dominantColor || '',
      url: pin.url || '',
      query: queryStr,
      queryIndex: queryLookup.has(queryStr) ? queryLookup.get(queryStr) : 0,
    });
  }

  fs.writeFileSync(
    path.join(outDir, 'pins.json'),
    JSON.stringify({
      queries: args.queries,
      totalUniquePins: result.totalUniquePins,
      duplicatesRemoved: result.duplicatesRemoved,
      downloadedCount: catalog.length,
      items: catalog,
    }, null, 2),
    'utf8'
  );

  const totalSheets = Math.ceil(catalog.length / args.perSheet);
  const htmlFiles = [];
  for (let s = 0; s < totalSheets; s += 1) {
    const slice = catalog.slice(s * args.perSheet, (s + 1) * args.perSheet);
    if (!slice.length) continue;
    const htmlPath = path.join(outDir, `contact-sheet-${s + 1}.html`);
    fs.writeFileSync(htmlPath, buildContactSheetHtml(slice, s + 1, totalSheets, downloadsDir), 'utf8');
    htmlFiles.push(htmlPath);
  }

  const chromePath = args.renderPng ? findChromium() : null;
  if (chromePath && htmlFiles.length) {
    await renderSheetPngs(chromePath, htmlFiles);
  }

  console.log(JSON.stringify({
    outDir,
    totalUniquePins: result.totalUniquePins,
    duplicatesRemoved: result.duplicatesRemoved,
    catalogCount: catalog.length,
    sheetsGenerated: htmlFiles.length,
    pngRendered: Boolean(chromePath),
  }, null, 2));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
