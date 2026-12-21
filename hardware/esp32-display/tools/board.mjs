#!/usr/bin/env node
// Talks to the display board through a running ArduDeck (dev), so the USB port never has to be freed.
//   node tools/board.mjs serial "SHOT battery sample"
//   node tools/board.mjs flash [/abs/merged.bin] [--port /dev/cu.x] [--erase-settings]
import { readFileSync } from 'fs';
import { homedir } from 'os';
import { join } from 'path';

const args = process.argv.slice(2);
const take = (flag) => { const i = args.indexOf(flag); return i < 0 ? undefined : args.splice(i, 2)[1]; };
const port = take('--port');
const collect = take('--collect-ms');
const eraseAt = args.indexOf('--erase-settings');
if (eraseAt >= 0) args.splice(eraseAt, 1);
const [action, value] = args;
if (action !== 'flash' && !(action === 'serial' && value)) {
  console.error('usage: board.mjs serial "<command>" [--collect-ms n] | flash [bin] [--erase-settings]   (both take --port)');
  process.exit(2);
}
const call = action === 'serial'
  ? { name: 'display_serial', arguments: { command: value, port, ...(collect ? { collectMs: Number(collect) } : {}) } }
  : { name: 'display_flash', arguments: { bin: value, port, keepSettings: eraseAt < 0 } };

let mcp;
try { mcp = JSON.parse(readFileSync(join(homedir(), '.ardudeck', 'mcp.json'), 'utf8')); } catch { console.error('ArduDeck is not running'); process.exit(1); }
const stream = await fetch(mcp.sseUrl, { headers: { Accept: 'text/event-stream' } }).catch(() => null);
if (!stream?.ok) { console.error('ArduDeck is not running'); process.exit(1); }
let endpoint;
const send = (body) => fetch(endpoint, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', ...body }) });

const decoder = new TextDecoder();
let buffer = '';
for await (const chunk of stream.body) {
  buffer += decoder.decode(chunk, { stream: true });
  let end;
  while ((end = buffer.indexOf('\n\n')) >= 0) {
    const event = buffer.slice(0, end);
    buffer = buffer.slice(end + 2);
    const data = event.split('\n').filter((l) => l.startsWith('data: ')).map((l) => l.slice(6)).join('\n');
    if (event.startsWith('event: endpoint')) {
      endpoint = new URL(data, mcp.url).href;
      await send({ id: 1, method: 'initialize', params: { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'board', version: '1' } } });
    } else if (data) {
      const msg = JSON.parse(data);
      if (msg.id === 1) {
        await send({ method: 'notifications/initialized' });
        await send({ id: 2, method: 'tools/call', params: call });
      } else if (msg.id === 2) {
        const text = msg.error?.message ?? msg.result.content.map((c) => c.text).join('\n');
        console.log(text);
        let failed = !!msg.error || !!msg.result?.isError;
        try { const r = JSON.parse(text); failed ||= r.success === false || !!r.error; } catch { failed = true; }
        process.exit(failed ? 1 : 0);
      }
    }
  }
}
console.error('ArduDeck closed the connection');
process.exit(1);
