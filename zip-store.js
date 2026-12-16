function zipHeader(length, signature) {
  const buffer = new ArrayBuffer(length);
  const view = new DataView(buffer);
  view.setUint32(0, signature, true);
  return view;
}

function makePhotoZip(items) {
  const data = [];
  const directory = [];
  const encoder = new TextEncoder();
  let offset = 0;
  let directorySize = 0;

  for (const {photo, bytes} of items) {
    const name = encoder.encode(photo.name.replace(/[\\/\u0000-\u001f]/g, '_'));
    const local = zipHeader(30, 0x04034b50);
    local.setUint16(4, 20, true);
    local.setUint16(6, 0x0800, true);
    local.setUint16(12, 33, true);
    local.setUint32(14, photo.crc, true);
    local.setUint32(18, bytes.byteLength, true);
    local.setUint32(22, bytes.byteLength, true);
    local.setUint16(26, name.byteLength, true);

    const entry = zipHeader(46, 0x02014b50);
    entry.setUint16(4, 20, true);
    entry.setUint16(6, 20, true);
    entry.setUint16(8, 0x0800, true);
    entry.setUint16(14, 33, true);
    entry.setUint32(16, photo.crc, true);
    entry.setUint32(20, bytes.byteLength, true);
    entry.setUint32(24, bytes.byteLength, true);
    entry.setUint16(28, name.byteLength, true);
    entry.setUint32(42, offset, true);

    data.push(local.buffer, name, bytes);
    directory.push(entry.buffer, name);
    offset += local.byteLength + name.byteLength + bytes.byteLength;
    directorySize += entry.byteLength + name.byteLength;
  }

  const end = zipHeader(22, 0x06054b50);
  end.setUint16(8, items.length, true);
  end.setUint16(10, items.length, true);
  end.setUint32(12, directorySize, true);
  end.setUint32(16, offset, true);
  return new Blob([...data, ...directory, end.buffer], {type: 'application/zip'});
}
