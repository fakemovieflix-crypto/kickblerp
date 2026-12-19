import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

// A content-based version stays the same across restarts of the same code.
export function buildOverlayVersion(publicDir) {
  const assets = ['overlay.html', 'social.js', 'overlay.js'];
  const hash = crypto.createHash('sha256');
  let template = '';
  for (const name of assets) {
    const bytes = fs.readFileSync(path.join(publicDir, name));
    hash.update(name + '\0').update(bytes).update('\0');
    if (name === 'overlay.html') template = bytes.toString('utf8');
  }
  const version = hash.digest('hex').slice(0, 20);
  const stamped = template.replace('data-kb-overlay-build="__KB_OVERLAY_BUILD__"', 'data-kb-overlay-build="' + version + '"');
  const html = stamped.replace(/(<script src="\/(?:overlay|social)\.js)"/g, '$1?v=' + version + '"');
  return {version, html, template: stamped};
}
