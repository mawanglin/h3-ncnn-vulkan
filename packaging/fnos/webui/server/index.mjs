import {
  chmodSync,
  createReadStream,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { createServer as createHttpServer } from 'node:http';
import { createServer as createHttpsServer } from 'node:https';
import { createServer as createNetServer } from 'node:net';
import { extname, join, resolve } from 'node:path';
import { hostname, networkInterfaces } from 'node:os';
import { createPrivateKey, X509Certificate } from 'node:crypto';
import { fileURLToPath } from 'node:url';

import { createAuthManager } from './auth.mjs';
import { createConfigStore } from './config.mjs';
import { createVulkanManager } from './vulkan.mjs';
import { createModelManager } from './models.mjs';
import { createJobManager } from './jobs.mjs';
import { parseMultipart } from './multipart.mjs';
import { selfSigned } from './tls-cert.mjs';

const __dirname = resolve(fileURLToPath(import.meta.url), '..');
const DIST_DIR = resolve(__dirname, '..', 'dist');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
  '.webm': 'video/webm',
  '.mkv': 'video/x-matroska',
  '.wav': 'audio/wav',
};

const configStore = createConfigStore();
const auth = createAuthManager(configStore.paths.authFile);
const sseClients = new Set();

function emitEvent(event, data) {
  const payload = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const res of sseClients) {
    try {
      res.write(payload);
    } catch {
      sseClients.delete(res);
    }
  }
}

const vulkan = createVulkanManager(configStore);
const models = createModelManager(configStore, emitEvent);
const jobs = createJobManager(configStore, vulkan, emitEvent);

function sendJson(res, status, data, extraHeaders = {}) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...extraHeaders,
  });
  res.end(body);
}

async function readJsonBody(req, limitBytes = 2 * 1024 * 1024) {
  let size = 0;
  const chunks = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limitBytes) throw new Error('请求体过大');
    chunks.push(chunk);
  }
  const raw = Buffer.concat(chunks).toString('utf8');
  return raw ? JSON.parse(raw) : {};
}

function streamFileWithRange(req, res, filePath) {
  if (!existsSync(filePath)) {
    sendJson(res, 404, { error: '文件不存在' });
    return;
  }
  const stat = statSync(filePath);
  const ext = extname(filePath).toLowerCase();
  const contentType = MIME[ext] || 'application/octet-stream';
  const range = req.headers.range;

  if (range) {
    const m = range.match(/bytes=(\d*)-(\d*)/);
    if (!m) {
      res.writeHead(416, { 'Content-Range': `bytes */${stat.size}` });
      res.end();
      return;
    }
    const start = m[1] ? Number(m[1]) : 0;
    const end = m[2] ? Math.min(Number(m[2]), stat.size - 1) : stat.size - 1;
    if (start > end || start >= stat.size) {
      res.writeHead(416, { 'Content-Range': `bytes */${stat.size}` });
      res.end();
      return;
    }
    res.writeHead(206, {
      'Content-Range': `bytes ${start}-${end}/${stat.size}`,
      'Accept-Ranges': 'bytes',
      'Content-Length': end - start + 1,
      'Content-Type': contentType,
      'Cache-Control': 'private, max-age=3600',
    });
    createReadStream(filePath, { start, end }).pipe(res);
  } else {
    res.writeHead(200, {
      'Content-Length': stat.size,
      'Accept-Ranges': 'bytes',
      'Content-Type': contentType,
      'Cache-Control': 'private, max-age=3600',
    });
    createReadStream(filePath).pipe(res);
  }
}

function listGallery() {
  const dir = configStore.paths.outputsDir;
  mkdirSync(dir, { recursive: true });
  const files = readdirSync(dir)
    .filter((f) => /\.(webm|mkv)$/i.test(f) && !f.startsWith('.'))
    .map((filename) => {
      const full = join(dir, filename);
      const st = statSync(full);
      let meta = null;
      const metaPath = `${full}.meta.json`;
      if (existsSync(metaPath)) {
        try {
          meta = JSON.parse(readFileSync(metaPath, 'utf8'));
        } catch {}
      }
      return {
        filename,
        url: `api/outputs/${encodeURIComponent(filename)}`,
        format: extname(filename).slice(1).toLowerCase(),
        sizeBytes: st.size,
        mtime: st.mtime.toISOString(),
        meta,
      };
    })
    .sort((a, b) => b.mtime.localeCompare(a.mtime));
  return files;
}

function loadTlsMaterial() {
  const customCert = join(configStore.paths.tlsDir, 'cert.pem');
  const customKey = join(configStore.paths.tlsDir, 'key.pem');
  if (existsSync(customCert) && existsSync(customKey)) {
    try {
      const cert = readFileSync(customCert, 'utf8');
      const key = readFileSync(customKey, 'utf8');
      const x509 = new X509Certificate(cert);
      if (!x509.checkPrivateKey(createPrivateKey(key))) {
        throw new Error('自定义证书与私钥不匹配');
      }
      console.log(`[tls] using custom certificate from ${configStore.paths.tlsDir}`);
      return { cert, key };
    } catch (err) {
      console.error(`[tls] custom cert invalid (${err.message}), falling back to self-signed`);
    }
  }

  const tlsCacheDir = join(configStore.paths.dataDir, 'tls');
  mkdirSync(tlsCacheDir, { recursive: true });
  const certFile = join(tlsCacheDir, 'cert.pem');
  const keyFile = join(tlsCacheDir, 'key.pem');
  const metaFile = join(tlsCacheDir, 'san.json');

  const ips = ['127.0.0.1', '::1'];
  for (const list of Object.values(networkInterfaces())) {
    for (const iface of list || []) {
      if (iface.address && !iface.internal && !iface.address.startsWith('fe80')) ips.push(iface.address);
    }
  }
  const hosts = ['localhost', hostname()].filter(Boolean);
  const sig = JSON.stringify({ hosts: [...new Set(hosts)].sort(), ips: [...new Set(ips)].sort() });

  if (existsSync(certFile) && existsSync(keyFile) && existsSync(metaFile)) {
    try {
      if (readFileSync(metaFile, 'utf8') === sig) {
        return { cert: readFileSync(certFile, 'utf8'), key: readFileSync(keyFile, 'utf8') };
      }
    } catch {}
  }

  const generated = selfSigned({ commonName: 'H3 Studio', hosts, ips });
  writeFileSync(certFile, generated.cert, { mode: 0o644 });
  writeFileSync(keyFile, generated.key, { mode: 0o600 });
  writeFileSync(metaFile, sig, 'utf8');
  console.log(`[tls] generated self-signed ECDSA P-256 cert for ${hosts.join(', ')} (${ips.length} IPs)`);
  return generated;
}

function checkGatewayAccess(req) {
  const userId = String(req.headers['x-trim-userid'] || '').trim();
  const isAdmin = String(req.headers['x-trim-isadmin'] || '').trim().toLowerCase() === 'true';
  const access = configStore.runtimeMeta.gatewayAccess;
  if (access === 'all') {
    if (!userId) return { ok: false, user: null };
    return { ok: true, user: isAdmin ? `飞牛管理员 (${userId})` : `飞牛用户 (${userId})` };
  }
  if (!isAdmin) return { ok: false, user: null };
  return { ok: true, user: userId ? `飞牛管理员 (${userId})` : '飞牛管理员' };
}

async function handleRequest(req, res, { isHttps = false, viaGateway = false } = {}) {
  const urlObj = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
  let pathname = urlObj.pathname;
  const method = req.method || 'GET';

  if (viaGateway) {
    // 飞牛网关（桌面图标 / FN Connect）先校验 X-Trim-* 登录态
    const gwAuth = checkGatewayAccess(req);
    if (!gwAuth.ok) {
      res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('当前飞牛账号无权访问 H3 Studio（请在应用设置里调整网关访问权限）。\n');
      return;
    }
    const prefix = configStore.paths.gatewayPrefix;
    if (prefix) {
      if (pathname === prefix) {
        res.writeHead(302, { Location: `${prefix}/${urlObj.search}` });
        res.end();
        return;
      }
      if (pathname.startsWith(`${prefix}/`)) {
        pathname = pathname.slice(prefix.length) || '/';
      }
    }
    req._gatewayUser = gwAuth.user;
  } else if (configStore.runtimeMeta.httpsEnabled && !isHttps && !pathname.startsWith('/api/health')) {
    // 仅直连端口开启 HTTPS 时将明文 HTTP 308 跳转到 HTTPS
    const host = req.headers.host || `localhost:${configStore.runtimeMeta.port}`;
    res.writeHead(308, { Location: `https://${host}${req.url}` });
    res.end();
    return;
  }

  // 健康检查与认证接口不需要登录
  if (method === 'GET' && pathname === '/api/health') {
    sendJson(res, 200, { ok: true, version: configStore.runtimeMeta.appVersion, viaGateway });
    return;
  }

  if (method === 'GET' && pathname === '/api/auth/status') {
    if (viaGateway) {
      sendJson(res, 200, {
        authenticated: true,
        authEnabled: true,
        viaGateway: true,
        user: req._gatewayUser || '飞牛管理员',
        expectedUser: auth.getUsername(),
      });
      return;
    }
    const check = auth.authenticateRequest(req);
    sendJson(res, 200, {
      authenticated: check.ok,
      authEnabled: check.authEnabled,
      viaGateway: false,
      user: check.ok ? check.user : null,
      expectedUser: auth.getUsername(),
    });
    return;
  }

  if (method === 'POST' && pathname === '/api/auth/login') {
    try {
      const body = await readJsonBody(req);
      if (!auth.verifyCredentials(body.username, body.password)) {
        sendJson(res, 401, { error: '用户名或密码不正确' });
        return;
      }
      sendJson(
        res,
        200,
        { ok: true, user: body.username },
        { 'Set-Cookie': auth.makeSetCookieHeader(body.username, isHttps) },
      );
    } catch (err) {
      sendJson(res, 400, { error: err.message });
    }
    return;
  }

  if (method === 'POST' && pathname === '/api/auth/logout') {
    sendJson(res, 200, { ok: true }, { 'Set-Cookie': auth.makeClearCookieHeader() });
    return;
  }

  // 静态前端资源直接放行（前端自带登录页拦截）
  if (!pathname.startsWith('/api/')) {
    serveStatic(req, res, pathname);
    return;
  }

  // 以下所有 /api/* 均需认证（飞牛网关入口已在上方通过 X-Trim-* 校验）
  const authResult = viaGateway ? { ok: true, user: req._gatewayUser } : auth.authenticateRequest(req);
  if (!authResult.ok) {
    sendJson(res, 401, { error: '请先登录 H3 Studio' });
    return;
  }

  try {
    // ---- SSE 实时事件流 ----
    if (method === 'GET' && pathname === '/api/events') {
      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no',
      });
      res.write(`event: hello\ndata: ${JSON.stringify({ ts: Date.now() })}\n\n`);
      sseClients.add(res);
      const keepAlive = setInterval(() => {
        try {
          res.write(': ping\n\n');
        } catch {
          clearInterval(keepAlive);
          sseClients.delete(res);
        }
      }, 20000);
      req.on('close', () => {
        clearInterval(keepAlive);
        sseClients.delete(res);
      });
      return;
    }

    // ---- 硬件与系统状态 ----
    if (method === 'GET' && pathname === '/api/hardware') {
      const force = urlObj.searchParams.get('refresh') === '1';
      const [vk, sel] = await Promise.all([vulkan.probe(force), vulkan.resolveGpuSelection(null)]);
      sendJson(res, 200, {
        vulkan: vk,
        activeSelection: sel,
        system: vulkan.getSystemTelemetry(),
        runtime: configStore.runtimeMeta,
      });
      return;
    }

    // ---- 全局配置（含 GPU 自动/指定选择） ----
    if (method === 'GET' && pathname === '/api/config') {
      sendJson(res, 200, {
        config: configStore.get(),
        paths: {
          modelsRoot: configStore.paths.modelsRoot,
          activeModelDir: configStore.getActiveModelDir(),
          outputsDir: configStore.paths.outputsDir,
          lorasDir: configStore.paths.lorasDir,
          shareDir: configStore.paths.shareDir,
        },
        runtime: configStore.runtimeMeta,
      });
      return;
    }

    if (method === 'PUT' && pathname === '/api/config') {
      const body = await readJsonBody(req);
      const saved = configStore.save(body);
      const activeSelection = await vulkan.resolveGpuSelection(null);
      emitEvent('config-updated', { config: saved, activeSelection });
      sendJson(res, 200, { config: saved, activeSelection });
      return;
    }

    // ---- 模型与 LoRA 管理 ----
    if (method === 'GET' && pathname === '/api/models') {
      sendJson(res, 200, models.getStatus());
      return;
    }

    if (method === 'POST' && pathname === '/api/models/download') {
      const body = await readJsonBody(req);
      const dl = await models.startDownload(body.bundleId);
      sendJson(res, 200, { download: dl });
      return;
    }

    if (method === 'POST' && pathname === '/api/models/download/cancel') {
      sendJson(res, 200, { cancelled: models.cancelDownload() });
      return;
    }

    if (method === 'POST' && pathname === '/api/storage/clear-tmp') {
      const freedBytes = models.clearWeightTmpDir();
      sendJson(res, 200, { ok: true, freedBytes });
      return;
    }

    if (method === 'POST' && pathname === '/api/loras/upload') {
      const { files } = await parseMultipart(req, {
        destDir: configStore.paths.lorasDir,
        allowedExts: ['.safetensors'],
        maxFileSize: 16 * 1024 * 1024 * 1024,
        preserveFilename: true,
      });
      sendJson(res, 200, { files, loras: models.listLoras() });
      return;
    }

    if (method === 'POST' && pathname === '/api/loras/download') {
      const body = await readJsonBody(req);
      const dl = await models.startLoraDownload(body.loraId);
      sendJson(res, 200, { download: dl });
      return;
    }

    if (method === 'DELETE' && pathname.startsWith('/api/loras/')) {
      const name = decodeURIComponent(pathname.slice('/api/loras/'.length));
      models.deleteLora(name);
      sendJson(res, 200, { ok: true, loras: models.listLoras() });
      return;
    }

    // ---- 上传参考素材（图片 / 视频 / 音频） ----
    if (method === 'POST' && pathname === '/api/uploads') {
      const { files } = await parseMultipart(req, {
        destDir: configStore.paths.uploadsDir,
        allowedExts: ['.png', '.jpg', '.jpeg', '.webp', '.webm', '.mkv', '.wav'],
        maxFileSize: 2 * 1024 * 1024 * 1024,
      });
      const enriched = files.map((f) => ({
        ...f,
        url: `api/uploads/${encodeURIComponent(f.savedName)}`,
      }));
      sendJson(res, 200, { files: enriched });
      return;
    }

    if (method === 'GET' && pathname.startsWith('/api/uploads/')) {
      const name = decodeURIComponent(pathname.slice('/api/uploads/'.length)).replace(/[\\/]/g, '');
      streamFileWithRange(req, res, join(configStore.paths.uploadsDir, name));
      return;
    }

    // ---- 任务、显存预估与队列 ----
    if (method === 'POST' && pathname === '/api/estimate') {
      const body = await readJsonBody(req);
      const result = await jobs.estimateMemory(body);
      sendJson(res, 200, result);
      return;
    }

    if (method === 'GET' && pathname === '/api/jobs') {
      sendJson(res, 200, { jobs: jobs.list() });
      return;
    }

    if (method === 'POST' && pathname === '/api/jobs') {
      const body = await readJsonBody(req);
      const job = await jobs.enqueue(body);
      sendJson(res, 201, { job });
      return;
    }

    const cancelMatch = pathname.match(/^\/api\/jobs\/([^/]+)\/cancel$/);
    if (method === 'POST' && cancelMatch) {
      const job = jobs.cancelJob(decodeURIComponent(cancelMatch[1]));
      sendJson(res, 200, { job });
      return;
    }

    const jobDelMatch = pathname.match(/^\/api\/jobs\/([^/]+)$/);
    if (method === 'DELETE' && jobDelMatch) {
      const delFile = urlObj.searchParams.get('deleteFile') === '1';
      jobs.deleteJob(decodeURIComponent(jobDelMatch[1]), delFile);
      sendJson(res, 200, { ok: true });
      return;
    }

    // ---- 作品库与视频流 ----
    if (method === 'GET' && pathname === '/api/gallery') {
      sendJson(res, 200, { items: listGallery() });
      return;
    }

    if (method === 'GET' && pathname.startsWith('/api/outputs/')) {
      const name = decodeURIComponent(pathname.slice('/api/outputs/'.length)).replace(/[\\/]/g, '');
      const full = join(configStore.paths.outputsDir, name);
      if (urlObj.searchParams.get('download') === '1') {
        res.setHeader('Content-Disposition', `attachment; filename="${name}"`);
      }
      streamFileWithRange(req, res, full);
      return;
    }

    if (method === 'DELETE' && pathname.startsWith('/api/outputs/')) {
      const name = decodeURIComponent(pathname.slice('/api/outputs/'.length)).replace(/[\\/]/g, '');
      const full = join(configStore.paths.outputsDir, name);
      if (existsSync(full)) unlinkSync(full);
      if (existsSync(`${full}.meta.json`)) unlinkSync(`${full}.meta.json`);
      sendJson(res, 200, { ok: true });
      return;
    }

    // ---- 服务日志查看 ----
    if (method === 'GET' && pathname === '/api/logs') {
      const lf = configStore.paths.logFile;
      if (!lf || !existsSync(lf)) {
        sendJson(res, 200, { lines: [], path: lf || '' });
        return;
      }
      const raw = readFileSync(lf, 'utf8');
      const lines = raw.split(/\r?\n/).slice(-300);
      sendJson(res, 200, { lines, path: lf });
      return;
    }

    sendJson(res, 404, { error: '未找到接口' });
  } catch (err) {
    sendJson(res, 400, { error: err?.message || String(err) });
  }
}

function serveStatic(req, res, pathname) {
  let rel = pathname === '/' ? '/index.html' : pathname;
  if (rel.includes('..')) {
    res.writeHead(403);
    res.end();
    return;
  }
  let target = join(DIST_DIR, rel);
  if (!existsSync(target) || statSync(target).isDirectory()) {
    target = join(DIST_DIR, 'index.html');
  }
  if (!existsSync(target)) {
    res.writeHead(503, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('H3 Studio 前端尚未构建');
    return;
  }
  const ext = extname(target).toLowerCase();
  res.writeHead(200, {
    'Content-Type': MIME[ext] || 'application/octet-stream',
    'Cache-Control': ext === '.html' ? 'no-cache' : 'public, max-age=31536000, immutable',
  });
  createReadStream(target).pipe(res);
}

// ---- 启动服务（支持 HTTP 与同端口 HTTP+HTTPS 复用） ----
const port = configStore.runtimeMeta.port;
const host = process.env.H3_BIND_HOST || '0.0.0.0';

const tuneServer = (srv) => {
  srv.requestTimeout = 0; // 大文件上传、长时间 SSE 流不能被默认超时掐断
  srv.timeout = 0;
  srv.keepAliveTimeout = 65_000;
  return srv;
};

const httpServer = tuneServer(createHttpServer((req, res) => handleRequest(req, res, { isHttps: false, viaGateway: false })));
let mainServer = httpServer;

if (configStore.runtimeMeta.httpsEnabled) {
  const { key, cert } = loadTlsMaterial();
  const httpsServer = tuneServer(createHttpsServer({ key, cert }, (req, res) => handleRequest(req, res, { isHttps: true, viaGateway: false })));
  // 按首个字节区分 TLS 握手 (0x16) 与明文 HTTP：必须 pauseOnConnect + readable/read(1)，避免流进入 flowing 模式导致 TLSSocket 丢掉 ClientHello
  mainServer = createNetServer({ pauseOnConnect: true }, (socket) => {
    socket.once('readable', () => {
      const first = socket.read(1);
      if (!first) {
        socket.destroy();
        return;
      }
      socket.unshift(first);
      if (first[0] === 0x16) {
        httpsServer.emit('connection', socket);
      } else {
        httpServer.emit('connection', socket);
      }
      socket.resume();
    });
    socket.on('error', () => socket.destroy());
  });
}

// 飞牛网关 Unix Socket（支持飞牛桌面图标与 FN Connect 外网免密访问）
let gatewayServer = null;
const gatewaySocketPath = configStore.paths.gatewaySocket;
if (gatewaySocketPath) {
  try {
    if (existsSync(gatewaySocketPath)) unlinkSync(gatewaySocketPath);
    gatewayServer = tuneServer(createHttpServer((req, res) => handleRequest(req, res, { isHttps: false, viaGateway: true })));
    gatewayServer.on('error', (err) => {
      console.error(`[gateway] socket error on ${gatewaySocketPath}: ${err.message}`);
    });
    gatewayServer.listen(gatewaySocketPath, () => {
      try {
        chmodSync(gatewaySocketPath, 0o666);
      } catch {}
      console.log(
        `[gateway] listening on unix:${gatewaySocketPath} (prefix=${configStore.paths.gatewayPrefix}, access=${configStore.runtimeMeta.gatewayAccess})`,
      );
    });
  } catch (err) {
    console.error(`[gateway] failed to bind ${gatewaySocketPath}: ${err.message}`);
  }
}

mainServer.on('error', (err) => {
  console.error(`[server] listen failed on ${host}:${port}: ${err.message}`);
  process.exit(1);
});

mainServer.listen(port, host, () => {
  console.log(
    `[server] H3 Studio listening on ${configStore.runtimeMeta.httpsEnabled ? 'http+https' : 'http'}://${host}:${port} (models=${configStore.getActiveModelDir()})`,
  );
  // 后台预热一次 Vulkan 探测
  vulkan.probe(true).then((vk) => {
    console.log(`[vulkan] detected ${vk.gpus.length} GPU(s): ${vk.gpus.map((g) => `#${g.index} ${g.name}`).join(', ') || 'none'}`);
  });
});

function shutdown(sig) {
  console.log(`[server] received ${sig}, shutting down...`);
  jobs.stopAll();
  models.cancelDownload();
  for (const res of sseClients) {
    try {
      res.end();
    } catch {}
  }
  if (gatewayServer) {
    try {
      gatewayServer.close();
      if (gatewaySocketPath && existsSync(gatewaySocketPath)) unlinkSync(gatewaySocketPath);
    } catch {}
  }
  mainServer.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 5000).unref();
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
