import test from 'node:test';
import assert from 'node:assert/strict';
import { createStore } from '../src/store.js';
import { handleEvent, sweepAbandonedCarts } from '../src/handler.js';

const T = Date.parse('2026-12-10T10:00:00Z');
const paid = (id, cus = 'c1', prod = 'p1', at = T) => ({ id, type: 'payment.succeeded', customerId: cus, productId: prod, at });

test('successful payment grants access, updates CRM, alerts the team', () => {
  const s = createStore();
  assert.equal(handleEvent(s, paid('e1')).status, 'processed');
  assert.ok(s.access.get('c1').has('p1'));
  assert.equal(s.crm.get('c1').status, 'customer');
  assert.equal(s.alerts.filter((a) => a.channel === '#new-customers').length, 1);
});

test('the same webhook delivered twice is applied once', () => {
  const s = createStore();
  handleEvent(s, paid('e1'));
  assert.equal(handleEvent(s, paid('e1')).status, 'duplicate_event_ignored');
  assert.equal(s.charges.length, 1);
  assert.equal(s.alerts.length, 1);
});

test('a failed payment never grants access', () => {
  const s = createStore();
  handleEvent(s, { id: 'e2', type: 'payment.failed', customerId: 'c2', productId: 'p1', reason: 'card_declined', at: T });
  assert.equal(s.access.get('c2')?.has('p1') ?? false, false);
  assert.ok(s.crm.get('c2').tags.has('payment-failed'));
  assert.equal(s.alerts[0].channel, '#payments');
});

test('a second charge for the same product within the window is flagged, not accepted', () => {
  const s = createStore();
  handleEvent(s, paid('e1'));
  assert.equal(handleEvent(s, paid('e2', 'c1', 'p1', T + 60000)).status, 'flagged_duplicate_charge');
  assert.equal(s.charges.length, 1);
  assert.ok(s.alerts.some((a) => /duplicate charge/i.test(a.text)));
});

test('a crash after granting access, then a retry, does not double-apply', () => {
  const s = createStore();
  assert.throws(() => handleEvent(s, paid('e1'), { crashAfterAccess: true }));
  assert.equal(s.processed.has('e1'), false);          // not marked done, so the retry will run
  assert.equal(handleEvent(s, paid('e1')).status, 'processed');
  assert.equal(s.charges.length, 1);                   // charge recorded once
  assert.equal(s.access.get('c1').size, 1);            // access granted once
  assert.equal(s.alerts.filter((a) => a.channel === '#new-customers').length, 1);
  assert.equal(s.crm.get('c1').status, 'customer');    // CRM completed on retry
});

test('refund revokes access and tags the CRM record', () => {
  const s = createStore();
  handleEvent(s, paid('e1'));
  handleEvent(s, { id: 'e3', type: 'charge.refunded', customerId: 'c1', productId: 'p1', at: T + 1000 });
  assert.equal(s.access.get('c1').has('p1'), false);
  assert.ok(s.crm.get('c1').tags.has('refunded'));
});

test('refunded customer can buy again without being flagged as a duplicate', () => {
  const s = createStore();
  handleEvent(s, paid('e1'));
  handleEvent(s, { id: 'e3', type: 'charge.refunded', customerId: 'c1', productId: 'p1', at: T + 1000 });
  assert.equal(handleEvent(s, paid('e4', 'c1', 'p1', T + 2000)).status, 'processed');
  assert.ok(s.access.get('c1').has('p1'));
});

test('unknown or malformed events are alerted to a human, never dropped', () => {
  const s = createStore();
  assert.equal(handleEvent(s, { id: 'e9', type: 'weird.thing', customerId: 'c1', at: T }).status, 'unhandled');
  assert.equal(handleEvent(s, { type: 'payment.succeeded' }).status, 'rejected');
  assert.equal(s.alerts.filter((a) => a.channel === '#automation-errors').length, 2);
});

test('abandoned-cart sweep tags unpaid leads once, and skips buyers', () => {
  const s = createStore();
  handleEvent(s, paid('e1', 'buyer', 'p1'));
  const carts = [{ customerId: 'lead', productId: 'p1', startedAt: T }, { customerId: 'buyer', productId: 'p1', startedAt: T }];
  assert.deepEqual(sweepAbandonedCarts(s, carts, T + 2 * 3600000), ['lead']);
  assert.deepEqual(sweepAbandonedCarts(s, carts, T + 3 * 3600000), []); // re-running changes nothing
  assert.ok(s.crm.get('lead').tags.has('abandoned-cart'));
  assert.equal(s.crm.get('buyer').tags.has('abandoned-cart'), false);
});

test('a purchase clears the abandoned-cart tag', () => {
  const s = createStore();
  sweepAbandonedCarts(s, [{ customerId: 'c1', productId: 'p1', startedAt: T }], T + 2 * 3600000);
  handleEvent(s, paid('e1', 'c1', 'p1', T + 3 * 3600000));
  assert.equal(s.crm.get('c1').tags.has('abandoned-cart'), false);
});
