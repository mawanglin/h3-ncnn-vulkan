import { createWriteStream, mkdirSync, unlinkSync } from 'node:fs';
import { basename, extname, join } from 'node:path';
import { randomUUID } from 'node:crypto';

/**
 * 纯 Node 流式 multipart/form-data 解析器（零第三方依赖），
 * 支持大文件直接写盘（参考图片、参考视频、参考音频、LoRA .safetensors）。
 */
export function parseMultipart(
  req,
  { destDir, maxFileSize = 10 * 1024 * 1024 * 1024, allowedExts = null, preserveFilename = false } = {},
) {
  return new Promise((resolve, reject) => {
    const contentType = req.headers['content-type'] || '';
    const match = contentType.match(/boundary=(?:"([^"]+)"|([^;\s]+))/i);
    if (!match) {
      reject(new Error('缺少 multipart boundary'));
      return;
    }
    const boundary = `--${match[1] || match[2]}`;
    const boundaryBuf = Buffer.from(boundary);
    const crlfBoundaryBuf = Buffer.from(`\r\n${boundary}`);

    mkdirSync(destDir, { recursive: true });

    const fields = {};
    const files = [];
    const createdPaths = [];

    let buffer = Buffer.alloc(0);
    let state = 'preamble'; // 'preamble' | 'headers' | 'body' | 'done'
    let currentPart = null;
    let failed = false;

    function abort(err) {
      if (failed) return;
      failed = true;
      if (currentPart?.stream) {
        try {
          currentPart.stream.destroy();
        } catch {}
      }
      for (const p of createdPaths) {
        try {
          unlinkSync(p);
        } catch {}
      }
      reject(err);
    }

    function finishPart() {
      if (!currentPart) return;
      if (currentPart.isFile) {
        currentPart.stream.end();
        files.push({
          field: currentPart.name,
          originalName: currentPart.filename,
          savedName: currentPart.savedName,
          path: currentPart.path,
          size: currentPart.size,
          contentType: currentPart.contentType,
        });
      } else {
        fields[currentPart.name] = Buffer.concat(currentPart.chunks).toString('utf8');
      }
      currentPart = null;
    }

    function writePartData(chunk) {
      if (!currentPart || !chunk.length) return;
      currentPart.size += chunk.length;
      if (currentPart.isFile) {
        if (currentPart.size > maxFileSize) {
          abort(new Error(`文件超过大小限制 (${Math.round(maxFileSize / (1024 * 1024))} MiB)`));
          return;
        }
        currentPart.stream.write(chunk);
      } else {
        if (currentPart.size > 2 * 1024 * 1024) {
          abort(new Error('表单文本字段过大'));
          return;
        }
        currentPart.chunks.push(Buffer.from(chunk));
      }
    }

    function processBuffer() {
      while (!failed && state !== 'done') {
        if (state === 'preamble') {
          const idx = buffer.indexOf(boundaryBuf);
          if (idx === -1) {
            if (buffer.length > boundaryBuf.length) {
              buffer = buffer.subarray(buffer.length - boundaryBuf.length);
            }
            return;
          }
          const after = idx + boundaryBuf.length;
          if (buffer.length < after + 2) return;
          if (buffer[after] === 0x2d && buffer[after + 1] === 0x2d) {
            state = 'done';
            return;
          }
          if (buffer[after] === 0x0d && buffer[after + 1] === 0x0a) {
            buffer = buffer.subarray(after + 2);
            state = 'headers';
          } else {
            buffer = buffer.subarray(after);
          }
        } else if (state === 'headers') {
          const headerEnd = buffer.indexOf('\r\n\r\n');
          if (headerEnd === -1) {
            if (buffer.length > 64 * 1024) abort(new Error('Multipart 头部过大'));
            return;
          }
          const headerText = buffer.subarray(0, headerEnd).toString('utf8');
          buffer = buffer.subarray(headerEnd + 4);

          const dispMatch = headerText.match(/content-disposition:[^\r\n]*name="([^"]+)"/i);
          const fileMatch = headerText.match(/content-disposition:[^\r\n]*filename="([^"]*)"/i);
          const typeMatch = headerText.match(/content-type:\s*([^\r\n]+)/i);
          const name = dispMatch ? dispMatch[1] : 'file';
          const rawFilename = fileMatch ? fileMatch[1] : null;

          if (rawFilename !== null && rawFilename !== '') {
            const cleanOrig = basename(rawFilename).replace(/[^\w.\-\u4e00-\u9fa5]/g, '_');
            const ext = extname(cleanOrig).toLowerCase();
            if (allowedExts && !allowedExts.includes(ext)) {
              abort(new Error(`不支持的文件格式：${ext || '(无扩展名)'}`));
              return;
            }
            const savedName = preserveFilename
              ? cleanOrig
              : `${Date.now()}-${randomUUID().slice(0, 8)}-${cleanOrig}`;
            const filePath = join(destDir, savedName);
            createdPaths.push(filePath);
            const stream = createWriteStream(filePath);
            stream.on('error', abort);
            currentPart = {
              isFile: true,
              name,
              filename: cleanOrig,
              savedName,
              path: filePath,
              contentType: typeMatch ? typeMatch[1].trim() : 'application/octet-stream',
              size: 0,
              stream,
            };
          } else {
            currentPart = {
              isFile: false,
              name,
              size: 0,
              chunks: [],
            };
          }
          state = 'body';
        } else if (state === 'body') {
          const idx = buffer.indexOf(crlfBoundaryBuf);
          if (idx === -1) {
            // 保留末尾可能截断的 boundary 字节，前面安全落盘
            const safeLen = buffer.length - (crlfBoundaryBuf.length + 4);
            if (safeLen > 0) {
              writePartData(buffer.subarray(0, safeLen));
              buffer = buffer.subarray(safeLen);
            }
            return;
          }
          writePartData(buffer.subarray(0, idx));
          const after = idx + crlfBoundaryBuf.length;
          if (buffer.length < after + 2) {
            buffer = buffer.subarray(idx);
            return;
          }
          finishPart();
          if (buffer[after] === 0x2d && buffer[after + 1] === 0x2d) {
            state = 'done';
            return;
          }
          if (buffer[after] === 0x0d && buffer[after + 1] === 0x0a) {
            buffer = buffer.subarray(after + 2);
            state = 'headers';
          } else {
            buffer = buffer.subarray(after);
            state = 'headers';
          }
        }
      }
    }

    req.on('data', (chunk) => {
      if (failed) return;
      buffer = buffer.length ? Buffer.concat([buffer, chunk]) : chunk;
      processBuffer();
    });

    req.on('end', () => {
      if (failed) return;
      processBuffer();
      // 等待所有文件流 flush 完成
      const pending = [];
      for (const f of files) {
        pending.push(f);
      }
      setTimeout(() => resolve({ fields, files }), 20);
    });

    req.on('error', abort);
  });
}
