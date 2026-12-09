// Payment event handler. Rules it enforces:
//  1. The same event delivered twice (webhook retry) is applied once.
//  2. Access is granted ONLY for a paid charge, never for failed or incomplete ones.
//  3. A refund revokes exactly the access it granted.
//  4. A second paid charge for the same customer + product inside a window is flagged, not silently accepted.
//  5. Every side effect is idempotent, so a crash halfway and a retry cannot double-apply anything.
//  6. Anything unexpected is alerted to a human, never dropped.

const DUPLICATE_WINDOW_MS = 10 * 60 * 1000;

function once(store, key, fn) {
  if (store.effects.has(key)) return false;
  fn();
  store.effects.add(key);
  return true;
}

function crmRecord(store, customerId) {
  if (!store.crm.has(customerId)) store.crm.set(customerId, { status: 'lead', tags: new Set(), notes: [] });
  return store.crm.get(customerId);
}

function alert(store, event, channel, text) {
  once(store, `alert:${event.id}:${channel}`, () => store.alerts.push({ channel, text, eventId: event.id }));
}

export function handleEvent(store, event, opts = {}) {
  const { crashAfterAccess = false } = opts; // test hook: simulate a crash mid-processing

  if (!event || !event.id || !event.type || !event.customerId) {
    store.alerts.push({ channel: '#automation-errors', text: `Malformed event rejected: ${JSON.stringify(event)}`, eventId: event?.id ?? null });
    return { status: 'rejected' };
  }

  if (store.processed.has(event.id)) return { status: 'duplicate_event_ignored' };

  const crm = crmRecord(store, event.customerId);

  switch (event.type) {
    case 'payment.succeeded': {
      const recent = store.charges.find(
        (c) => c.customerId === event.customerId && c.productId === event.productId &&
               !c.refunded && Math.abs(event.at - c.at) <= DUPLICATE_WINDOW_MS && c.eventId !== event.id
      );
      if (recent) {
        alert(store, event, '#payments', `Possible duplicate charge: ${event.customerId} paid for ${event.productId} twice within 10 minutes (events ${recent.eventId}, ${event.id}). Review for refund.`);
        store.processed.set(event.id, { status: 'flagged_duplicate_charge' });
        return { status: 'flagged_duplicate_charge' };
      }
      once(store, `charge:${event.id}`, () => store.charges.push({ eventId: event.id, customerId: event.customerId, productId: event.productId, at: event.at, refunded: false }));
      once(store, `access:${event.id}`, () => {
        if (!store.access.has(event.customerId)) store.access.set(event.customerId, new Set());
        store.access.get(event.customerId).add(event.productId);
      });
      if (crashAfterAccess) throw new Error('simulated crash after granting access');
      once(store, `crm:${event.id}`, () => { crm.status = 'customer'; crm.tags.add(`bought:${event.productId}`); crm.tags.delete('abandoned-cart'); });
      alert(store, event, '#new-customers', `New customer: ${event.customerId} bought ${event.productId}.`);
      break;
    }
    case 'payment.failed': {
      // No access change. Route the lead to a recovery sequence and tell the team.
      once(store, `crm:${event.id}`, () => { crm.tags.add('payment-failed'); crm.notes.push(`Payment failed for ${event.productId}: ${event.reason ?? 'unknown'}`); });
      alert(store, event, '#payments', `Payment failed: ${event.customerId}, ${event.productId} (${event.reason ?? 'unknown'}). No access granted.`);
      break;
    }
    case 'charge.refunded': {
      once(store, `revoke:${event.id}`, () => {
        store.access.get(event.customerId)?.delete(event.productId);
        const c = store.charges.find((x) => x.customerId === event.customerId && x.productId === event.productId && !x.refunded);
        if (c) c.refunded = true;
      });
      once(store, `crm:${event.id}`, () => { crm.tags.add('refunded'); crm.tags.delete(`bought:${event.productId}`); crm.notes.push(`Refund for ${event.productId}`); });
      alert(store, event, '#refunds', `Refund: ${event.customerId}, ${event.productId}. Access revoked.`);
      break;
    }
    default:
      alert(store, event, '#automation-errors', `Unhandled event type "${event.type}" (${event.id}). Needs a look.`);
      store.processed.set(event.id, { status: 'unhandled' });
      return { status: 'unhandled' };
  }

  store.processed.set(event.id, { status: 'processed' });
  return { status: 'processed' };
}

// Abandoned cart: lead started checkout, has not paid within the window. Moves them into nurture.
// Safe to run on a schedule repeatedly: tagging is idempotent, and a purchase removes the tag.
export function sweepAbandonedCarts(store, carts, now, windowMs = 60 * 60 * 1000) {
  const moved = [];
  for (const cart of carts) {
    const paid = store.access.get(cart.customerId)?.has(cart.productId);
    if (paid || now - cart.startedAt < windowMs) continue;
    const crm = crmRecord(store, cart.customerId);
    once(store, `abandoned:${cart.customerId}:${cart.productId}`, () => {
      crm.tags.add('abandoned-cart');
      moved.push(cart.customerId);
    });
  }
  return moved;
}
