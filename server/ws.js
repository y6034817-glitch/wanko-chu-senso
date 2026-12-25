// 依存なしの最小WebSocket実装(RFC 6455 / テキストのみ)
import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';

const MAX = 4096;

function frame(opcode, payload) {
  const n = payload.length;
  const head = n < 126 ? Buffer.from([0x80 | opcode, n])
    : n < 65536 ? Buffer.from([0x80 | opcode, 126, n >> 8, n & 255])
    : Buffer.from([0x80 | opcode, 127, 0, 0, 0, 0, (n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255]);
  return Buffer.concat([head, payload]);
}

export function acceptWebSocket(req, socket) {
  const key = req.headers['sec-websocket-key'];
  if (!key || (req.headers.upgrade || '').toLowerCase() !== 'websocket') { socket.destroy(); return null; }
  const accept = crypto.createHash('sha1').update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
  socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
  socket.setNoDelay(true);

  const ws = new EventEmitter();
  let buf = Buffer.alloc(0), closed = false, alive = true;
  const finish = () => {
    if (closed) return;
    closed = true; clearInterval(beat); socket.destroy(); ws.emit('close');
  };
  const beat = setInterval(() => {
    if (!alive) return finish();   // 応答がない接続は切断扱い
    alive = false;
    socket.write(frame(9, Buffer.alloc(0)));
  }, 5000);

  ws.send = obj => { if (!closed) socket.write(frame(1, Buffer.from(JSON.stringify(obj)))); };
  ws.close = () => { if (!closed) socket.write(frame(8, Buffer.alloc(0))); finish(); };

  socket.on('data', chunk => {
    buf = Buffer.concat([buf, chunk]);
    while (!closed && buf.length >= 2) {
      const op = buf[0] & 15, masked = buf[1] & 128;
      let len = buf[1] & 127, off = 2;
      if (len === 126) { if (buf.length < 4) return; len = buf.readUInt16BE(2); off = 4; }
      else if (len === 127) return finish();
      if (!masked || len > MAX || !(buf[0] & 128)) return finish();
      if (buf.length < off + 4 + len) return;
      const mask = buf.subarray(off, off + 4);
      const data = Buffer.from(buf.subarray(off + 4, off + 4 + len));
      for (let i = 0; i < data.length; i++) data[i] ^= mask[i % 4];
      buf = buf.subarray(off + 4 + len);
      alive = true;
      if (op === 8) return finish();
      if (op === 9) socket.write(frame(10, data));
      if (op === 1) {
        try { ws.emit('message', JSON.parse(data.toString('utf8'))); } catch { return finish(); }
      }
    }
  });
  socket.on('close', finish);
  socket.on('end', finish);
  socket.on('error', finish);
  return ws;
}
