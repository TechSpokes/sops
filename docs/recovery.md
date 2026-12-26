# Recovering an external write

First experiment for [issue 6](https://github.com/TechSpokes/sops/issues/6). The [reference transition](../tools/recovery.mjs) handles one logical write. The host supplies ordered observations, including stable execution and effect identities. A claim allocates an attempt and records a distinct delivery ID. The attempt counter never replaces the logical effect identity.

| Before | Event | After | Dispatch |
| --- | --- | --- | --- |
| Pending | Successful conditional claim | Claimed | One envelope, only after commit |
| Claimed | Interrupted or lost response | Uncertain | None |
| Claimed or uncertain | Confirmed receipt | Completed | None |
| Uncertain | Previous worker fenced and non-execution established | Pending | None until a new claim |
| Completed | Same receipt redelivered | Completed, version unchanged | None |

A store must atomically compare the expected version and commit the transition for that execution and effect. Discard proposed deliveries on conflict. Never send a replayed transition's effects. Pending work lives in the snapshot. A restart after a successful claim can mean either a crash before sending or a crash after a successful remote write. Both require reconciliation. A timeout, expired lease or missing receipt alone cannot authorize a second write. If the host cannot establish an outcome, leave the effect uncertain.

The [tests](../test/recovery.test.mjs) serialize snapshots and simulate two claimants using the same version. Run `node --test test/recovery.test.mjs` after installing the locked dependencies. The in-memory store demonstrates a conditional commit contract. It provides no production durability, fencing service or network delivery guarantee.

Open work includes cancellation, a join with a single logical continuation, and revision-bound approval of staged artifacts while preserving the previous publication. A real adapter will need evidence that its transaction and fencing semantics match these assumptions.
