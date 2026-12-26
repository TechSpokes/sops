# Workflow document experiment

[S1](https://github.com/TechSpokes/sops/issues/19) starts with the
[payment and registration fragment](../examples/workflows/coffee-payment.yaml)
of the [draft coffee shop](../examples/coffee-shop.sops). This is an
unreleased subset of the [workflow schema](../schemas/workflow/1.0.0.schema.json).

One document implements one provided request/reply operation. Each required
slot identifies an operation in an external catalog. Deployment supplies
bindings, resource locks and authority separately. The draft uses the existing
composition profile's narrow HTTPS pattern pending full resource validation.

A call binds its input before dispatch. A successful result makes its output
available on the success edge only. The error edge handles a declared business
failure. An uncertain delivery must be reconciled before choosing an edge.
A terminal step returns a binding or names a provided error and binds its payload.

Run `node --test test/workflow.test.mjs` after installing the locked dependencies.
The reader checks structure, slots, targets and data availability. It does
not verify catalog behavior or payload compatibility. Full delegation,
collection bodies, source location diagnostics and migration remain open.
