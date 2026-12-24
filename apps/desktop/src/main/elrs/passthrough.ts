/** Reaching the ELRS chip inside an EdgeTX radio through the radio's USB, like ETXinitPassthrough.py of ExpressLRS (GPL-3.0). */

import { SerialPort } from 'serialport';
import { closePort, trackPort } from '../firmware/board-port.js';
import { ElrsError } from './catalog.js';

const RADIO_BAUD = 460800;
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

class Line {
  private text = '';
  constructor(private readonly port: SerialPort) {
    port.on('data', (d: Buffer) => { this.text = (this.text + d.toString('latin1')).slice(-50_000); });
    port.on('error', () => { /* the waiting read runs into its time limit */ });
  }
  clear(): void { this.text = ''; }
  send(data: string): Promise<void> {
    return new Promise((resolve, reject) => this.port.write(data, (err) => (err ? reject(new ElrsError('portBusy', err.message)) : this.port.drain(() => resolve()))));
  }
  /** Waits for `end` and drops everything up to it. */
  async until(end: string, ms: number): Promise<boolean> {
    const deadline = Date.now() + ms;
    for (;;) {
      const at = this.text.indexOf(end);
      if (at >= 0) { this.text = this.text.slice(at + end.length); return true; }
      if (Date.now() >= deadline) return false;
      await wait(15);
    }
  }
}

async function withPort<T>(path: string, baudRate: number, work: (line: Line) => Promise<T>): Promise<T> {
  const port = trackPort(new SerialPort({ path, baudRate, autoOpen: false }));
  const line = new Line(port);
  await new Promise<void>((resolve, reject) => port.open((err) => (err ? reject(new ElrsError('portBusy', err.message)) : resolve())));
  try { return await work(line); } finally { await closePort(port); }
}

/** Restarts the radio's internal module into its loader and hands the USB cable over to it. */
export async function openRadioPassthrough(path: string): Promise<void> {
  await withPort(path, RADIO_BAUD, async (line) => {
    const command = async (text: string) => {
      line.clear();
      await line.send(`${text}\n`);
      if (!(await line.until('set: ', 1000)) || !(await line.until('> ', 1000))) throw new ElrsError('noCli');
    };
    await command('set pulses 0');
    await command('set rfmod 0 power off');
    await wait(500);
    await command('set rfmod 0 bootpin 1');
    await wait(100);
    await command('set rfmod 0 power on');
    await wait(100);
    await command('set rfmod 0 bootpin 0');
    await line.send(`serialpassthrough rfmod 0 ${RADIO_BAUD}\n`);
    await wait(200);
  });
}
