# TypeScript types for providers

Logic lives in providers. Their authors can get typed inputs, outputs and
errors from the same catalog and lock that the compiler uses.

```sh
node tools/types.mjs examples/orders examples/orders/catalog.d.ts
```

The command writes one `.d.ts` file without dependencies. Every operation has
an input, an output, a union of its declared errors as `{ code, value }` and a
handler. Names come from the path of the contract and the operation. See the
[generated file](../examples/orders/catalog.d.ts) for the orders example.

## A handler

A handler returns the output as `{ ok }` or one declared error as
`{ error: { code, value } }`, like an answer in a [test script](testing.md).
It throws for anything else. This is [charge.mts](../examples/orders/charge.mts),
which Node 24 runs as it is.

```ts
import type { OrdersPayments1ChargeHandler } from './catalog.d.ts'

// A real provider keeps this in its database.
const receipts = new Map<string, string>()

export const charge: OrdersPayments1ChargeHandler = (input, { businessKey }) => {
  if (input.amount > 500_000) return { error: { code: 'declined', value: { reason: 'over the limit' } } }
  const receipt = receipts.get(businessKey) ?? 'R' + (receipts.size + 1)
  receipts.set(businessKey, receipt)
  return { ok: { receipt } }
}
```

The second argument identifies the delivery. `businessKey` is there if the
contract [declares one](writes.md). [Standard checks](checks.md) have no
handler, because the engine evaluates them.

## What the types cover

The types follow `type`, `const`, `enum`, `anyOf`, `oneOf`, `properties`,
`required`, `additionalProperties`, `items` and references inside the lock.
Limits such as `minLength`, `minimum` or `format` do not change a type. A
schema with any other keyword, or with a word that is no keyword, becomes
`unknown`, and the command lists it on standard error with its location.
Fields of an open object that are not described are `unknown` too.

The command reads the text of the locked schemas and checks no value, so it
refuses no keyword. A reference that the lock does not hold is refused with
`UNRESOLVED_REFERENCE` and the reference.

The types help while writing code and check nothing at run time. The engine
validates every input and output against the locked schemas.
