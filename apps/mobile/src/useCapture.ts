import * as AppIntents from 'expo-app-intents';
import type { CaptureEvent } from '@finance/core';
import { addEvents, localIso } from './inbox';

type Invocation = AppIntents.AppIntentInvocation;

const text = (p: Record<string, unknown>, k: string) => (typeof p[k] === 'string' && p[k] ? (p[k] as string) : undefined);

/** Converts a queued Shortcuts invocation (see app-intents/CaptureIntents.swift) to a capture event. */
export function toEvent(inv: Invocation): CaptureEvent | null {
  const p = inv.params;
  const receivedAt = localIso(inv.createdAt);
  if (inv.name === 'bankNotification') {
    return { id: inv.id, source: 'notification', receivedAt, app: text(p, 'app'), title: text(p, 'title'), subtitle: text(p, 'subtitle'), body: text(p, 'body') };
  }
  if (inv.name === 'applePayTransaction') {
    return { id: inv.id, source: 'applepay', receivedAt, merchant: text(p, 'merchant'), amount: text(p, 'amount'), card: text(p, 'card') };
  }
  return null;
}

/**
 * Moves every queued capture into the inbox, then removes it from the native
 * queue. Runs on launch (events captured while the app was closed) and for each
 * new capture while the app is open.
 */
export function useCapture(onAdded: (events: CaptureEvent[]) => void): void {
  AppIntents.useAppIntents(async (pending) => {
    if (!pending.length) return;
    const events = pending.map(toEvent).filter((e): e is CaptureEvent => e !== null);
    const fresh = await addEvents(events);
    for (const inv of pending) await AppIntents.removePendingInvocationAsync(inv.id);
    if (fresh.length) onAdded(fresh);
  });
}
