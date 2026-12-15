/**
 * Zero-dependency multipart/form-data parser for audio & image uploads.
 */
export function parseMultipart(bodyBuffer, contentType) {
  const match = /boundary=(?:"([^"]+)"|([^;\s]+))/i.exec(contentType || '');
  if (!match) {
    throw new Error('Missing multipart boundary');
  }
  const boundary = match[1] || match[2];
  const delimiter = Buffer.from(`--${boundary}`);
  const fields = {};
  const files = [];

  let pos = bodyBuffer.indexOf(delimiter);
  if (pos === -1) return { fields, files };

  while (pos !== -1) {
    const start = pos + delimiter.length;
    // End boundary "--"
    if (bodyBuffer[start] === 45 && bodyBuffer[start + 1] === 45) break;

    const headerStart = bodyBuffer[start] === 13 && bodyBuffer[start + 1] === 10 ? start + 2 : start;
    const headerEnd = bodyBuffer.indexOf(Buffer.from('\r\n\r\n'), headerStart);
    if (headerEnd === -1) break;

    const rawHeaders = bodyBuffer.subarray(headerStart, headerEnd).toString('utf8');
    const dataStart = headerEnd + 4;
    const nextBoundary = bodyBuffer.indexOf(delimiter, dataStart);
    if (nextBoundary === -1) break;

    // Strip trailing \r\n before next boundary
    let dataEnd = nextBoundary;
    if (bodyBuffer[dataEnd - 2] === 13 && bodyBuffer[dataEnd - 1] === 10) {
      dataEnd -= 2;
    }

    const partData = bodyBuffer.subarray(dataStart, dataEnd);
    const dispMatch = /Content-Disposition:\s*form-data;\s*([^;\r\n]+(?:;\s*[^;\r\n]+)*)/i.exec(rawHeaders);
    const typeMatch = /Content-Type:\s*([^\r\n;]+)/i.exec(rawHeaders);

    if (dispMatch) {
      const nameMatch = /name="([^"]+)"/i.exec(dispMatch[1]);
      const fileMatch = /filename="([^"]*)"/i.exec(dispMatch[1]);
      const fieldName = nameMatch ? nameMatch[1] : '';

      if (fileMatch && fileMatch[1]) {
        files.push({
          fieldName,
          filename: fileMatch[1],
          contentType: typeMatch ? typeMatch[1].trim() : 'application/octet-stream',
          data: Buffer.from(partData),
        });
      } else if (fieldName) {
        fields[fieldName] = partData.toString('utf8');
      }
    }

    pos = nextBoundary;
  }

  return { fields, files };
}
