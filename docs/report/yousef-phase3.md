# Yousef Bisharah (Phase 3 report sections)

## Concurrency

When two students try to book the same slot, both can see it as free. We lock the slot with `SELECT ... FOR UPDATE` and check it again inside the transaction. We went with pessimistic locking because all the requests hit the same row, so they can wait and recheck without needing retry logic for conflicting writes. A partial unique index also enforces one confirmed booking per slot. In the local race test, 20 requests gave us one `201`, nineteen `409`s, one confirmed booking, and one email to the winner.

## Email and failure handling

We save the booking or cancellation and its email job in the same transaction. A separate worker sends through Mailpit, so booking still works if Mailpit is down. `FOR UPDATE SKIP LOCKED` lets a second worker skip jobs already being handled. The SMTP timeouts default to 5 seconds. Retries start at 5 seconds and double up to 5 minutes before jitter. Each retry uses the same `Message-ID`. After 6 failed attempts by default, the job stays `failed` so someone can check what happened and re-queue it. In our local outage test, it retried twice and sent one email after Mailpit came back.
