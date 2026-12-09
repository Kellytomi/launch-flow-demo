import { createStore } from './store.js';
import { handleEvent, sweepAbandonedCarts } from './handler.js';

const s = createStore();
const t0 = Date.parse('2026-12-10T10:00:00Z');
const run = (label, ev, opts) => { const r = handleEvent(s, ev, opts); console.log(`${label.padEnd(34)} -> ${r.status}`); };

run('1. successful purchase', { id: 'evt_1', type: 'payment.succeeded', customerId: 'cus_A', productId: 'mentorship', at: t0 });
run('2. same webhook delivered again', { id: 'evt_1', type: 'payment.succeeded', customerId: 'cus_A', productId: 'mentorship', at: t0 });
run('3. failed payment', { id: 'evt_2', type: 'payment.failed', customerId: 'cus_B', productId: 'mentorship', reason: 'card_declined', at: t0 });
run('4. duplicate charge (new event id)', { id: 'evt_3', type: 'payment.succeeded', customerId: 'cus_A', productId: 'mentorship', at: t0 + 60000 });
try { run('5. crash mid-processing', { id: 'evt_4', type: 'payment.succeeded', customerId: 'cus_C', productId: 'course', at: t0 }, { crashAfterAccess: true }); }
catch (e) { console.log(`${'5. crash mid-processing'.padEnd(34)} -> crashed (${e.message})`); }
run('5b. retry after the crash', { id: 'evt_4', type: 'payment.succeeded', customerId: 'cus_C', productId: 'course', at: t0 });
run('6. refund', { id: 'evt_5', type: 'charge.refunded', customerId: 'cus_A', productId: 'mentorship', at: t0 + 3600000 });
const moved = sweepAbandonedCarts(s, [{ customerId: 'cus_D', productId: 'course', startedAt: t0 }, { customerId: 'cus_C', productId: 'course', startedAt: t0 }], t0 + 2 * 3600000);
console.log(`${'7. abandoned cart sweep'.padEnd(34)} -> moved to nurture: ${moved.join(', ') || 'none'}`);

console.log('\nAccess now:', Object.fromEntries([...s.access].map(([k, v]) => [k, [...v]])));
console.log('Alerts sent:'); s.alerts.forEach((a) => console.log(`  ${a.channel}  ${a.text}`));
