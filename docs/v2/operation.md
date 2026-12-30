# Operation

An operation is the work a [step](step.md) asks for. It receives data and
returns data, or it fails.

An operation is an extension of a [concept](concept.md). It inherits `id`,
`name`, `definition`, `details` and `schema`.

Its `schema` defines the object it is: the operation object.

## What an operation is for

An operation is what is given to whoever develops its implementation: a person
or an agent. It holds the information needed to develop the proper
implementation.

Write an operation for one piece of work that the unit does itself: a
calculation, a look into what the unit keeps, one question to an AI model, one
decision, one thing a person does. It is the right size when it can be built and
tried alone, and when it can fail only as a whole.

Write a [procedure](procedure.md) instead when the definition needs "and
then", or when another unit does the work.

| To say | Write |
| --- | --- |
| The work uses something from before this run, such as a price list | `retrieves` |
| The work leaves something for later runs, such as an order | `stores` |
| Asking a second time does no harm, such as a look-up | `repeatable: true` |
| The rule, its reasons and its borders | `definition` and `details` |

## Operation and implementation

| Word | Meaning | Where |
| --- | --- | --- |
| Operation | The work, described | In the specification |
| Implementation | The code that does the work | Outside the specification. An engine hooks it on the step |

## Who defines an operation

A unit defines its procedures. A procedure defines its steps. A step defines
its operation, unless it calls or triggers a procedure.

An operation is written inside its step, under `operation`. A step has at most
one operation. An operation is written nowhere else.

Work that several steps need is a [procedure](procedure.md). A procedure is
written once and called by its id.

## Keys of an operation

| Key | Holds |
| --- | --- |
| `receives` | The schema of the data the operation receives |
| `returns` | The schema of the data the operation returns |
| `retrieves` | What the operation takes from what its unit keeps: names, each with its schema |
| `stores` | What the operation gives its unit to keep: names, each with its schema |
| `repeatable` | `true` when asking for the operation again is safe |

These keys are taken from the position of the operation when they are not
written:

| Key | Value |
| --- | --- |
| `id` | The address of its step, a dot, `operation` |
| `name` | `<step name> operation` |
| `receives` | The `passes` of its step |
| `returns` | The `expects` of its step. For a step that routes, a schema that allows only its `redirects` |

A written key is kept. When both the step and its operation have a schema,
what goes in or comes back must match both.

## What the step says and what the operation says

| | Says | Its scope |
| --- | --- | --- |
| Step | What the slot is, and what kind of work happens there | The procedure: the context, the landing points and the error exit |
| Operation | What the implementer needs to build the work | The work alone: what it receives, what it returns and what it must do |

An operation knows nothing of the procedure it is used in. It does not see the
context. For a step that routes, it knows the landing points only as the
values it may return.

The `definition` of an operation says what the work must do. Its `details`
hold the rules and the reasons the implementer needs.

## What a unit keeps

Some things outlive a run: a price list, the orders taken, the time of the
last run. They are not in the context. A context lives for one run.

A unit keeps them. An operation says which of them it uses.

| The operation | Receives | Returns |
| --- | --- | --- |
| Without `retrieves` and `stores` | The data its step passes | The data its step expects |
| With `retrieves` | Also what its unit keeps under each name | |
| With `stores` | | Also what its unit is to keep under each name |

A kept thing belongs to the unit that executes the step. Two units that use
the same name keep two things.

A name has one schema in one unit. What an operation gives to be kept is
checked against that schema. A value that does not match is an error, and so
is a name that is not in `stores`.

An answer is taken whole or not at all. When anything in it is refused, what
it returns or what it stores, nothing is kept.

A name that was never stored holds nothing: the operation receives nothing
for it. A name in `stores` that does not come back leaves the kept thing as
it is.

### Operations that store take turns

Retrieving, working and storing is one piece of work. For one unit, the
operations that store are executed one at a time. Two runs that record an
order at the same moment get two numbers.

Each waits until the one before it has answered, or until the limit of its
step has passed. An operation that stores and may never answer needs a
[limit](step.md#a-limit-on-waiting-within) on its own step.

Nothing is held between two steps. A check and a change that must hold
together are written as one operation, which retrieves, decides and stores.

### Where it is kept

The specification does not say. The engine keeps it: in a file, in a
database, wherever whoever runs the system decides.

### A setting is what nobody stores

A thing that an operation retrieves and that no operation in the root stores
cannot come from the system. Whoever runs the system gives it: it is a
setting. The list of these is derived from the document. See
[where a system runs](host.md).

```yaml
price:
  definition: Finds the price of an article.
  reads:  { article: /parameters/article }
  writes: { price: /data/price }
  redirects: [end]
  passes:  { $ref: 'schemas.yaml#/components/schemas/ArticleGiven' }
  expects: { $ref: 'schemas.yaml#/components/schemas/PriceGiven' }
  operation:
    definition: Returns the price of the article it receives, from the price list.
    retrieves:
      prices: { $ref: 'schemas.yaml#/components/schemas/PriceList' }
```

No operation stores `prices`. The document says by itself that the price list
must be given.

## When an operation may be asked again

Work may give no answer: the line broke, or the limit of the step passed. The
work may have been done all the same.

An engine never asks twice for an operation that gave no answer, unless the
operation says `repeatable: true`.

`repeatable: true` means that asking again changes nothing more than asking
once: looking something up, or saving a thing under its own id. Whether and
how often an engine asks again is the concern of the engine.

Work that must not happen twice, and whose answer may be lost, is followed by
a step that looks up what happened.

## What an operation may use

What an operation needs is in what it receives: the data its step passes, and
what its unit keeps under the names in `retrieves`. When it receives the
[address of a large thing](context.md#a-large-thing-is-passed-by-its-address), it may open it.

The time now is not data that a step passes. An operation that needs it reads
the clock where it runs, and its definition says so, as the first operation of
the [customer sync](examples.md#customer-sync-a-job-without-a-person) does.

Work that reaches outside the unit is a procedure, and the step calls it.

## Example

What the author writes, inside the step:

```yaml
decrement:
  definition: Reduces the number by one.
  reads:  { number: /data/number }
  writes: { number: /data/number }
  redirects: [check]
  passes:  { $ref: 'schemas.yaml#/components/schemas/NumberIn' }
  expects: { $ref: 'schemas.yaml#/components/schemas/NumberOut' }
  operation:
    definition: Returns the number it receives, less one.
    details: The number never goes below zero. Given zero, the operation fails.
    repeatable: true
```

The operation object, complete. This is what the implementer receives:

```yaml
id: org.example.count-down.decrement.operation
name: Count down decrement operation
definition: Returns the number it receives, less one.
details: The number never goes below zero. Given zero, the operation fails.
receives: { $ref: 'schemas.yaml#/components/schemas/NumberIn' }
returns:  { $ref: 'schemas.yaml#/components/schemas/NumberOut' }
repeatable: true
```
