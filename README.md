# launch-flow-demo

A small demo of how I build launch-critical automations: a payment event goes in, and access, CRM and team alerts come out correctly, even when webhooks are retried, duplicated or interrupted halfway.

This is a demo of my approach with simulated events. It is not a client project. The CRM, access platform and Slack are in-memory stand-ins; in a live stack each is a Zapier/Make module or API call, and the same rules apply on top of them.

## What it guarantees

| Case | Behaviour |
|---|---|
| Same webhook delivered twice | Applied once |
| Failed or incomplete payment | Never grants access; lead tagged for recovery; team alerted |
| Duplicate charge (new event id, same customer and product, within 10 min) | Flagged to #payments for review, not silently accepted |
| Crash halfway through, then retry | Every side effect is idempotent, so nothing is applied twice and the rest completes |
| Refund | Revokes exactly the access it granted; CRM tagged; customer can buy again later |
| Unknown or malformed event | Alerted to #automation-errors, never dropped |
| Abandoned cart | Unpaid leads move to nurture once; buyers are skipped; a later purchase clears the tag |

## Run it

Requires Node 18+. No dependencies.

    npm test      # 10 tests covering the cases above
    npm run demo  # walks through a launch-day scenario and prints the alerts

## Where the logic lives

- `src/handler.js`: the event handler and abandoned-cart sweep
- `src/store.js`: the stand-in systems
- `test/handler.test.js`: the failure cases, as tests
