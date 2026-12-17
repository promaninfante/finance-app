import { File, Paths } from 'expo-file-system';
import { Platform } from 'react-native';
import type { CaptureEvent } from '@finance/core';

/**
 * The capture inbox: raw events and category decisions as JSON Lines in the
 * app's documents folder. Raw notification text never leaves the phone except
 * through the user's own Export.
 * On web (preview only) expo-file-system is a stub, so storage lives in memory.
 */
const NATIVE = Platform.OS !== 'web';
const EVENTS = 'capture-inbox.jsonl';
const DECISIONS = 'decisions.jsonl';

export interface Decision {
  eventId: string;
  category: string;
  merchant: string;
  amount: number;
  /** ISO timestamp of the decision. */
  at: string;
}

const memory: Record<string, string> = {};

function fileFor(name: string): File {
  return new File(Paths.document, name);
}

async function readText(name: string): Promise<string> {
  if (!NATIVE) return memory[name] ?? '';
  const f = fileFor(name);
  return f.exists ? await f.text() : '';
}

async function readLines<T>(name: string): Promise<T[]> {
  const out: T[] = [];
  for (const line of (await readText(name)).split('\n')) {
    if (!line.trim()) continue;
    try {
      out.push(JSON.parse(line) as T);
    } catch {
      // A torn write leaves one bad line; skip it rather than lose the file.
    }
  }
  return out;
}

async function appendLines(name: string, items: unknown[]): Promise<void> {
  if (!items.length) return;
  const data = items.map((x) => JSON.stringify(x)).join('\n') + '\n';
  if (!NATIVE) {
    memory[name] = (memory[name] ?? '') + data;
    return;
  }
  const f = fileFor(name);
  if (!f.exists) f.create();
  await f.write(data, { append: true });
}

export const loadEvents = () => readLines<CaptureEvent>(EVENTS);
export const loadDecisions = () => readLines<Decision>(DECISIONS);

/** Appends events whose id isn't stored yet (intent delivery is at-least-once). */
export async function addEvents(events: CaptureEvent[]): Promise<CaptureEvent[]> {
  const known = new Set((await loadEvents()).map((e) => e.id));
  const fresh = events.filter((e) => !known.has(e.id));
  await appendLines(EVENTS, fresh);
  return fresh;
}

export const addDecision = (d: Decision) => appendLines(DECISIONS, [d]);

export async function clearInbox(): Promise<void> {
  for (const name of [EVENTS, DECISIONS]) {
    delete memory[name];
    if (!NATIVE) continue;
    const f = fileFor(name);
    if (f.exists) f.delete();
  }
}

/** ISO 8601 with the device's UTC offset, e.g. 2026-12-17T12:04:00+01:00. */
export function localIso(ms: number = Date.now()): string {
  const d = new Date(ms);
  const off = -d.getTimezoneOffset();
  const pad = (n: number) => String(Math.floor(Math.abs(n))).padStart(2, '0');
  return (
    `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}` +
    `T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}` +
    `${off >= 0 ? '+' : '-'}${pad(off / 60)}:${pad(off % 60)}`
  );
}
