import crypto from 'node:crypto';

const EMPTY_HASH = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';

function hmacSha256(key, data, encoding) {
  const h = crypto.createHmac('sha256', key).update(data);
  return encoding ? h.digest(encoding) : h.digest();
}

function sha256Hex(data) {
  return crypto.createHash('sha256').update(data).digest('hex');
}

function encodeS3Path(key) {
  return String(key || '')
    .replace(/^\/+/, '')
    .split('/')
    .map((seg) => encodeURIComponent(seg))
    .join('/');
}

export function createR2Client({
  accountId = process.env.R2_ACCOUNT_ID || '',
  accessKeyId = process.env.R2_ACCESS_KEY_ID || '',
  secretAccessKey = process.env.R2_SECRET_ACCESS_KEY || '',
  bucket = process.env.R2_BUCKET || '',
  publicBaseUrl = process.env.R2_PUBLIC_BASE_URL || '',
} = {}) {
  const enabled = Boolean(accountId && accessKeyId && secretAccessKey && bucket);
  const host = `${accountId}.r2.cloudflarestorage.com`;
  const cleanPublicBase = String(publicBaseUrl || '').trim().replace(/\/+$/, '');

  function signHeaders({ method, key, payloadHash = EMPTY_HASH, extraHeaders = {} }) {
    const now = new Date();
    const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '');
    const dateStamp = amzDate.slice(0, 8);
    const canonicalUri = `/${encodeURIComponent(bucket)}/${encodeS3Path(key)}`;

    const baseHeaders = {
      host,
      'x-amz-content-sha256': payloadHash,
      'x-amz-date': amzDate,
    };
    for (const [k, v] of Object.entries(extraHeaders)) {
      if (v !== undefined && v !== null && v !== '') {
        baseHeaders[k.toLowerCase()] = String(v).trim();
      }
    }

    const sortedKeys = Object.keys(baseHeaders).sort();
    const canonicalHeaders = sortedKeys.map((k) => `${k}:${baseHeaders[k]}\n`).join('');
    const signedHeaders = sortedKeys.join(';');

    const canonicalRequest = [
      method.toUpperCase(),
      canonicalUri,
      '',
      canonicalHeaders,
      signedHeaders,
      payloadHash,
    ].join('\n');

    const scope = `${dateStamp}/auto/s3/aws4_request`;
    const stringToSign = [
      'AWS4-HMAC-SHA256',
      amzDate,
      scope,
      sha256Hex(canonicalRequest),
    ].join('\n');

    const kDate = hmacSha256(`AWS4${secretAccessKey}`, dateStamp);
    const kRegion = hmacSha256(kDate, 'auto');
    const kService = hmacSha256(kRegion, 's3');
    const kSigning = hmacSha256(kService, 'aws4_request');
    const signature = hmacSha256(kSigning, stringToSign, 'hex');

    const auth = `AWS4-HMAC-SHA256 Credential=${accessKeyId}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`;

    const outHeaders = {
      Authorization: auth,
      'x-amz-date': amzDate,
      'x-amz-content-sha256': payloadHash,
    };
    for (const [k, v] of Object.entries(extraHeaders)) {
      if (v !== undefined && v !== null && v !== '') {
        outHeaders[k] = String(v);
      }
    }
    return { url: `https://${host}${canonicalUri}`, headers: outHeaders };
  }

  async function putObject(key, buffer, contentType = 'application/octet-stream') {
    if (!enabled) throw new Error('Cloudflare R2 is not configured');
    const cleanKey = key.replace(/^\/+/, '');
    const payloadHash = sha256Hex(buffer);
    const { url, headers } = signHeaders({
      method: 'PUT',
      key: cleanKey,
      payloadHash,
      extraHeaders: {
        'Content-Type': contentType,
        'Cache-Control': 'public, max-age=31536000, immutable',
      },
    });
    const res = await fetch(url, {
      method: 'PUT',
      headers,
      body: buffer,
      signal: AbortSignal.timeout(45000),
    });
    if (!res.ok) {
      const txt = await res.text().catch(() => '');
      throw new Error(`R2 upload failed (${res.status}): ${txt.slice(0, 200)}`);
    }
    const publicUrl = cleanPublicBase
      ? `${cleanPublicBase}/${encodeS3Path(cleanKey)}`
      : `/media/r2/${encodeS3Path(cleanKey)}`;
    return { key: cleanKey, url: publicUrl };
  }

  async function deleteObject(key) {
    if (!enabled) throw new Error('R2 unavailable');
    const cleanKey = key.replace(/^\/+/, '');
    const { url, headers } = signHeaders({ method: 'DELETE', key: cleanKey });
    const res = await fetch(url, { method: 'DELETE', headers, redirect: 'error', signal: AbortSignal.timeout(6000) });
    if (!res.ok && res.status !== 404) {
      const txt = await res.text().catch(() => '');
      throw new Error(`R2 delete failed (${res.status}): ${txt.slice(0, 200)}`);
    }
  }

  async function verifyDeleted(key) {
    if (!enabled) throw new Error('R2 unavailable');
    const { url, headers } = signHeaders({ method: 'HEAD', key });
    const res = await fetch(url, { method: 'HEAD', headers, redirect: 'error', signal: AbortSignal.timeout(5000) });
    if (res.status !== 404) throw new Error('R2 absence unconfirmed (' + res.status + ')');
  }

  async function getObject(key, rangeHeader = '') {
    if (!enabled) throw new Error('Cloudflare R2 is not configured');
    const cleanKey = key.replace(/^\/+/, '');
    const extraHeaders = rangeHeader ? { Range: rangeHeader } : {};
    const { url, headers } = signHeaders({ method: 'GET', key: cleanKey, extraHeaders });
    return fetch(url, { method: 'GET', headers, signal: AbortSignal.timeout(45000) });
  }

  function extractKeyFromUrl(urlStr) {
    const s = String(urlStr || '');
    if (s.startsWith('/media/r2/')) {
      return decodeURIComponent(s.slice('/media/r2/'.length));
    }
    if (cleanPublicBase && s.startsWith(cleanPublicBase + '/')) {
      return decodeURIComponent(s.slice(cleanPublicBase.length + 1));
    }
    return null;
  }

  return {
    enabled,
    hasPublicBaseUrl: Boolean(cleanPublicBase),
    putObject,
    deleteObject,
    verifyDeleted,
    storageId: accountId && bucket ? sha256Hex(accountId + '/' + bucket) : '',
    getObject,
    extractKeyFromUrl,
    // Exposed for unit testing SigV4 deterministically
    _signHeaders: signHeaders,
  };
}
