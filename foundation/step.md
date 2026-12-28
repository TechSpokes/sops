# Step

Status: draft. Not locked.

A step is a slot in a [procedure](procedure.md). It calls an operation and
goes to the next step.

A procedure is built of steps. The steps carry the logic of the procedure.

## Terms

| Term | Meaning |
| --- | --- |
| Operation | The implementation hooked on a step. It receives data and returns data, or it fails |
| Landing point | A step of the same procedure where a step may go next |
| Error exit | The step where a step goes when its operation fails |

## What a step does

1. It reads from the [context](context.md).
2. It passes data to its operation.
3. The operation returns data, or it fails.
4. If the operation fails, the step takes the error exit.
5. Otherwise the step may write what came back into the context, and goes to a
   landing point.

A step is a wrapper of its operation. The operation does the work. The step
says what goes in, what must come back and where to go next.

## The contract with the procedure

| Key | Holds |
| --- | --- |
| `reads` | The places in the context the step reads |
| `writes` | The places in the context the step writes |
| `redirects` | The landing points of the step |
| `error` | The error exit of the step |

`redirects` is a plain list. It says where the step may go. It does not say
when.

## The contract with the operation

| Key | Holds |
| --- | --- |
| `passes` | The data the step passes to the operation |
| `expects` | The data the step requires back |

Both are references to schemas, written like the `schema` of a
[concept](concept.md).

A step is written against these two schemas, not against an implementation.
Any operation that satisfies them can be hooked on the step.

## Transform or route

The operation of a step returns one of two things, never both.

| The step | The operation returns | The step then |
| --- | --- | --- |
| Transforms | Data | Goes to its one landing point |
| Routes | One of the landing points of the step | Goes there |

The operation called by a step that routes must return one of the values in
`redirects`. The step does not interpret what comes back. The returned value is
the landing point.

Either step may write what came back, at the places it declares in `writes`.
A step that routes can write the landing point it was sent to. The context
then says where the run went.

## The error exit

A step takes the error exit when the system did not work:

- its operation fails;
- what comes back does not match `expects`;
- what comes back to a step that routes is not one of its `redirects`.

The error states what is wrong: what came back and what was allowed.

## Each

A step may call its operation once per item of a list.

| Key | Holds |
| --- | --- |
| `each` | The place of the list the step iterates on. It is one of the places the step reads |
| `concurrency` | How many calls may run at the same time. Absent means 1. 0 means all at once |

Without `each`, the step calls its operation once.

With `each`, the step passes one item per call. When all calls have returned,
it writes the results as a list, in the order of the items, and goes to its
landing point. If any call fails, the step takes the error exit.

The order of the results does not depend on `concurrency`.

## A step can call a procedure

The operation of a step can be a procedure. This is how workflows are nested.

## Check

| Finding | Reported when |
| --- | --- |
| Unknown step | A landing point or an error exit names a step that is not in the procedure |
| Unread list | `each` names a place the step does not read |

## Example

A step that routes and a step that transforms:

```yaml
check:
  reads: [/data/number]
  redirects: [decrement, done]      # the operation returns one of these
  error: report
  passes: { $ref: 'schemas.yaml#/components/schemas/Number' }

decrement:
  reads: [/data/number]
  writes: [/data/number]
  redirects: [check]
  error: report
  passes: { $ref: 'schemas.yaml#/components/schemas/Number' }
  expects: { $ref: 'schemas.yaml#/components/schemas/Number' }
```

A step that calls its operation once per item, two at a time:

```yaml
process:
  reads: [/data/items]
  each: /data/items
  concurrency: 2
  writes: [/data/results]
  redirects: [finish]
  error: report
  passes: { $ref: 'schemas.yaml#/components/schemas/Item' }
  expects: { $ref: 'schemas.yaml#/components/schemas/Result' }
```

## Not settled

- How an operation is hooked on a step.
- Whether a procedure called by a step runs on its own context, started from
  what the step passes.
- Whether a step that routes writes `expects`, since it is its `redirects`.
- A step that names no error exit.
- Different operations at the same time, waiting for all of them.
- Whether a step is a concept, and what its id is.
