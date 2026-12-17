import type { CaptureEvent } from '@finance/core';
import { localIso } from './inbox';

/**
 * SYNTHETIC events for trying the app in the simulator. Not real bank wording.
 * Includes an Apple Pay event and the bank push for the same purchase, to show
 * duplicate merging.
 */
export function sampleEvents(): CaptureEvent[] {
  const now = Date.now();
  const at = (minAgo: number) => localIso(now - minAgo * 60_000);
  const id = (k: string) => `sample-${k}-${now}`;
  return [
    { id: id('ap'), source: 'applepay', receivedAt: at(3), merchant: 'DELHAIZE GENT', amount: '€23.40', card: 'Visa 1234' },
    { id: id('n1'), source: 'notification', receivedAt: at(2.5), app: 'Sample Bank', title: 'Betaling', body: 'Betaling van € 23,40 bij DELHAIZE GENT 4521 met kaart ••1234.' },
    { id: id('n2'), source: 'notification', receivedAt: at(60), app: 'Sample Bank', title: 'Compra con tarjeta', body: 'Compra de 46,20 € en CARREFOUR MARKET con tu tarjeta terminada en 4321' },
    { id: id('n3'), source: 'notification', receivedAt: at(120), app: 'Sample Neobank', title: 'Starbucks', body: '€4.80 spent' },
    { id: id('n4'), source: 'notification', receivedAt: at(180), app: 'Sample Bank', title: 'Bizum recibido', body: 'Has recibido 15,00 € de ALEX. Concepto: cena' },
    { id: id('n5'), source: 'notification', receivedAt: at(240), app: 'Sample Bank', title: 'Nieuwe aanmelding', body: 'Je bent net aangemeld op een nieuw toestel.' },
  ];
}
