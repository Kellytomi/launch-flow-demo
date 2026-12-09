// In-memory stand-ins for the real systems (payment processor, course platform, CRM, Slack).
// In production each of these is a Zapier/Make module or an API call; the logic above them is what matters.
export function createStore() {
  return {
    processed: new Map(),   // event id -> result (idempotency ledger)
    effects: new Set(),     // effect keys already applied (makes each side effect idempotent)
    access: new Map(),      // customerId -> Set(productId)
    crm: new Map(),         // customerId -> { status, tags:Set, notes:[] }
    alerts: [],             // Slack-style notifications
    charges: [],            // paid charges, used for duplicate-charge detection
  };
}
