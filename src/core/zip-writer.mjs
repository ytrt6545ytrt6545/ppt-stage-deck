// 🗜️ 零依賴 ZIP 寫入器 (deflate + UTF-8 檔名)
import fs from 'fs';
import zlib from 'zlib';

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

export function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

export function writeZip(zipPath, entries, now = new Date()) {
  const dosTime = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1);
  const dosDate = ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();
  const locals = [];
  const centrals = [];
  let offset = 0;

  for (const { name, data } of entries) {
    const nameBuf = Buffer.from(name, 'utf8');
    const packed = zlib.deflateRawSync(data);
    const meta = Buffer.alloc(26);
    meta.writeUInt16LE(20, 0);
    meta.writeUInt16LE(0x0800, 2); // UTF-8 檔名
    meta.writeUInt16LE(8, 4);
    meta.writeUInt16LE(dosTime, 6);
    meta.writeUInt16LE(dosDate, 8);
    meta.writeUInt32LE(crc32(data), 10);
    meta.writeUInt32LE(packed.length, 14);
    meta.writeUInt32LE(data.length, 18);
    meta.writeUInt16LE(nameBuf.length, 22);

    const localSig = Buffer.from([0x50, 0x4b, 0x03, 0x04]);
    locals.push(localSig, meta, nameBuf, packed);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    meta.copy(central, 6);
    central.writeUInt32LE(offset, 42);
    centrals.push(central, nameBuf);

    offset += localSig.length + meta.length + nameBuf.length + packed.length;
  }

  const centralBuf = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(centralBuf.length, 12);
  end.writeUInt32LE(offset, 16);

  fs.writeFileSync(zipPath, Buffer.concat([...locals, centralBuf, end]));
}
