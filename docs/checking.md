# Find weak spots before the first run

One command shows what the compiler could not prove, logic that cannot do
what it seems to do, and every way a workflow can end.

```sh
node tools/check.mjs examples/support/workflow.yaml examples/support
```

The second argument is a directory with `catalog.json`, `dependencies.json`
and `payloads.json`. The command runs offline. None of its results change
the plan or its revision.

## Bindings

The compiler compares every binding with the schema of its target. This
covers call inputs, results, error payloads, decisions, loop conditions,
wait keys and aggregates. A finding has one of two statuses.

| Status | Meaning | From 1.2.0 | In 1.0.0 and 1.1.0 |
| --- | --- | --- | --- |
| `incompatible` | No value can fit | Compile error with source line | Listed |
| `runtime` | Depends on the data | Listed | Listed |

`compile` in [plan.mjs](../tools/plan.mjs) returns the list next to the
bundle. `compilePlan` returns the bundle alone. A `runtime` finding is not a
defect. It is a place where bad data ends a run after earlier calls may have
completed, so tighten the schema where you can.

### Every wrong field

The check never stops at the first wrong field. Since 1.2.0 the compile error
carries every `incompatible` finding of the document in `findings`. Each has
its location, code, line and column, and what was expected and found there.
A wrong field inside a value that a binding reads whole also has `path`, a
JSON Pointer from that value to the field.

- One finding keeps its own code and location.
- Several findings have the code `WRONG_FIELDS`. Its location is the
  innermost place that holds all of them, and its message says how many
  fields are wrong and names each one.

```text
2 fields are wrong
TYPE_MISMATCH /steps/go/input/object/amount/from at flow.yaml:9:24, expected integer, found string
TYPE_MISMATCH /steps/go/input/object/order/from at flow.yaml:8:23, expected string, found integer
```

A binding that gives the whole input as one value names the same two
fields.

```text
2 fields are wrong
TYPE_MISMATCH /steps/go/input/value at flow.yaml:7:14, field /amount, expected integer, found string
TYPE_MISMATCH /steps/go/input/value at flow.yaml:7:14, field /order, expected string, found integer
```

`check.mjs` prints this list and exits with status 1. Workflows of 1.0.0 and
1.1.0 are frozen. They still compile and only list their findings, in the
form they always had: one entry of `status`, `location` and `code` for each
location and code, in the order the bindings are read. A
[run](outcomes.md#evaluation-faults) names every problem of a step in
`findings` with `location` and `code` as well.

| Code | `expected` | `found` |
| --- | --- | --- |
| `TYPE_MISMATCH` | Types of the target | Types of the source |
| `MISSING_PATH` | The path up to the key that cannot exist | Keys that exist there |
| `MISSING_PROPERTY` | Required fields that are missing | Fields of the source |
| `EXTRA_PROPERTY` | Fields of the target | Fields it does not have |
| `UNLOCKED_SCHEMA` | Nothing | The reference |
| `UNDECLARED_EFFECT` | The effects that the workflow provides | The effects of the operation |

Both are lists of names without repeats in canonical key order. The other
codes have neither.

### Exact rules

Since 1.2.0 these rules decide which workflows compile, so every
implementation must apply them as written. A stricter or a cleverer check
would accept different documents. Whatever the rules do not call
`incompatible` compiles, and is listed as `runtime` unless it is proven.

**Schemas that cannot be used.** A 1.2.0 workflow uses the payloads of its
plan: the input, output and errors of the workflow, of every operation it
calls and of each status operation, and the schemas of a `wait` reply, an
aggregate state and a map item. It also uses every schema these lead to by
steps. The compiler refuses the workflow before it compares a binding, and
a run before its first step, by the first row that applies. Each error
names everything of its kind, in the order of a walk that reads the
members of a map such as `$defs` or `properties` by name, in code units.
The order of the keys in the file does not count.

| Code | What is refused | Names |
| --- | --- | --- |
| `DIALECT_MISMATCH`, `UNSUPPORTED_DYNAMIC` | A schema in the lock with a `$schema` of another draft, or with `$dynamicRef` or `$dynamicAnchor` | The resource of the first such schema |
| `UNRESOLVED_REFERENCE` | A `$ref` in the lock to a resource or an anchor that the lock does not have | The first such reference |
| `INVALID_SCHEMA` | A resource of the lock that is no schema of JSON Schema 2020-12 | The resource |
| `UNKNOWN_KEYWORD` | A word in a used schema that is no keyword of that draft, such as `minimun` | Each word at its place |
| `SCHEMA_CYCLE` | A used schema that returns to itself without a step into a property or an item | Each schema of the circle |
| `SCHEMA_DEPTH` | A way down from a payload of more than 64 steps | Each such payload |
| `UNRESOLVED_REFERENCE` | A `$ref` in a used schema with a JSON Pointer that leads to nothing | One such reference for each payload |
| `INVALID_SCHEMA` | A payload that cannot be prepared, such as a `pattern` that is no expression | The payload |

The first two rows are refusals of the
[lock reader](resources.md#diagnostics-and-limits), after its checks of the
lock itself. The reader comes first in every version. It reads every schema
of the lock, used or not, stops at its first problem and names one thing.
It goes through the resources as the lock imports them, each after the ones
it imports. In a resource it takes a schema before the schemas that it
holds, and those in this order: under `$defs`, `properties`,
`patternProperties` and `dependentSchemas`, then in `prefixItems`, `allOf`,
`anyOf` and `oneOf`, then `items`, `contains`, `additionalProperties`,
`propertyNames`, `not`, `if`, `then`, `else`, `unevaluatedItems`,
`unevaluatedProperties` and `contentSchema`. In one schema it looks at
`$schema` before the dynamic keywords. It looks up a reference only after
it has been through all schemas.

A place is the `$id` of the nearest resource and a JSON Pointer from there.

A step leads from a schema to the schema that it names with `$ref`, and to
each schema that it holds under one of these keywords. Every schema in a
list or a map is a step of its own.

| A step that | Through |
| --- | --- |
| stays at the value | `$ref`, `allOf`, `anyOf`, `oneOf`, `not`, `if`, `then`, `else`, `dependentSchemas` |
| enters a property, an item, a name or a content | `properties`, `patternProperties`, `additionalProperties`, `unevaluatedProperties`, `propertyNames`, `prefixItems`, `items`, `contains`, `unevaluatedItems`, `contentSchema` |

These are all the keywords of the draft whose value is a schema, a list of
schemas or a map of schemas, except `$defs`. A definition is held and never
entered, so it is used only if a reference names it. A keyword counts
wherever it stands, `then` also without `if`. A schema that is `true` or
`false` is not counted: no step leads to it.

A schema returns to itself if steps that stay at the value alone lead back
to it, as in `a: { anyOf: [{ type: string }, { $ref: a }] }`. No value can
be checked against such a schema to its end. A type that contains itself
through a step of the other kind is legal.

The depth of a schema is the number of steps on the longest way down from
it. Two schemas are in one circle if steps of any kind lead from each to
the other. A walk can pass every schema of a circle before it meets one
again, so a circle of n schemas counts as n - 1 steps, wherever it is
entered. To that comes the longest way out of it.

- A schema in no circle has the greatest of 1 plus the depth of T, over
  every step from it to a schema T. Without a step its depth is 0.
- Every schema of a circle of n schemas has n - 1, plus the greatest of 1
  plus the depth of T, over every step from any schema of the circle to a
  schema T outside it.

A payload is refused if its depth is more than 64. So a payload that names
a circle of 64 schemas with a reference has 64 steps, and one more schema
in the circle or one step out of it is too many. A tree,
`tree: { properties: { left: { $ref: tree } } }`, is a circle of two
schemas.

The lock reader comes before these rules in every version. It has a limit
of its own under the same code, which names a resource and follows no
reference: see [resources](resources.md#diagnostics-and-limits).

All of this is a property of the lock and the plan, measured without
comparing anything. So the same document gets the same answer every time,
whatever was checked before, and an implementation never depends on how
deep its own stack is. Workflows of 1.0.0 and 1.1.0 keep the lock reader
and the validator of their version.

A keyword of the draft that these rules do not read is never an error.
`minimum` without `type`, or `minLength` next to a `$ref`, makes a schema
unknown and nothing more. The run then checks the value against the whole
schema. It validates with every keyword of the draft wherever it stands,
and `format` says nothing about a value. So whatever compiles can run.

**Reading a schema.** Follow `$ref` to any resource, anchor or JSON Pointer in
the lock until a schema without `$ref` remains. Annotations may stand next to
a `$ref`. With other keywords beside it the schema counts as unknown, and so
does a chain of references that returns to itself. The annotations are
exactly `$id`, `$schema`, `$anchor`, `$comment`, `$defs`, `title`,
`description`, `default`, `deprecated`, `examples`, `readOnly` and
`writeOnly`. An object is closed if it has `additionalProperties: false` and
no `patternProperties`. The types are the `type` keyword, or else the type of
`const`, or else those of the `enum` values. A whole number is an integer, and
an integer is a number. A source with `anyOf` or `oneOf` is compared once for
each alternative. A finding is `incompatible` only if every alternative has
one that is.

Two schemas are the same only if they are the same place: one position in
one resource of the lock, after following references that stand alone.
Equal text at two places is two schemas, whatever the order of its keys.
This decides rule 1 below, and it decides when several alternatives are
one.

**Findings.** A finding belongs to a location in the document. Inside a
value that a binding reads whole it also has a `path` to the field. A
location and path have one finding for each code. `incompatible` wins over
`runtime`, and findings of the same status name together what is wrong
there. The order in which a document or a schema lists its keys has no
influence. Every list of findings is ordered by location in
[canonical key order](plans.md), key by key with a place before the places
inside it, then by path in the same order, and then by code.

**Reading a path.** Start from the [scope of the
step](outcomes.md#scope-of-a-step), where every object is closed. Take the
first rule that applies to the next key.

1. With `anyOf` or `oneOf` read each alternative. The key cannot exist if it
   cannot exist in any of them. It is optional if it cannot exist in some.
   Its value has the schema of each alternative where it can exist, and the
   same schema counts once.
2. A key in `properties` exists if the types include `object`. It is optional
   unless `required` names it and `object` is the only type.
3. Without any type the key is unknown.
4. The key cannot exist if the types do not include `array`, and the object is
   closed or the types do not include `object`.
5. Otherwise the key is unknown. This covers every index into a list.

Nothing further is checked below a key that is unknown or cannot exist. A
schema that takes more than 64 steps in a row at one value, or that returns
to itself there, says nothing about a key, so it is unknown. A 1.2.0
workflow cannot use such a schema at all.

`item` in a `project` body or in the `combine` of an aggregate is described
by `items` of the list, after following `$ref`. Nothing describes it if the
list has `prefixItems` or no `items`, or stands behind alternatives or a
reference that cannot be read.

**Comparing with the target.** Take the first rule that applies.

1. The same schema on both sides is proven, whatever its keywords. That
   means the same place and never equal text. Two references are the same
   schema if they lead to one place in the lock. Reading a schema decides
   that, so a keyword beside one of them or a reference outside the lock
   prevents it.
2. A target of `false` or without a common type is a `TYPE_MISMATCH`.
3. Two lists are compared by `items`. In this rule and the next, `type` must
   be exactly the string `array` or `object` on both sides. Any finding
   becomes one `CHECK_ITEMS`, because the list may be empty. This needs a
   target with no keywords other than `type`, `items` and annotations, and a
   source without `prefixItems`.
4. Two objects are compared by field. This needs `properties` in the source
   and a target with no keywords other than `type`, `properties`, `required`,
   a boolean `additionalProperties` and annotations.
5. Anything else is proven if the target only names types and they include
   every type of the source. If not, it is `CHECK_SCHEMA`. Drop `minimum` and
   `maximum` from the target first if the source has a `const` or limits
   within them.

A finding inside a field that the source may leave out is always `runtime`.

**A value that is read whole.** Rule 4 gives each finding about the value at
a key the path of that key: `/amount` for the field `amount`, and
`/order/amount` one object further out. A missing or an extra field is a
finding of the object that should hold it. Rule 3 keeps one `CHECK_ITEMS`
at the list and no paths into it. In an object binding each field has its
own location in the document instead, and a path starts below it.

A wrong field is a field of one pair of schemas. Two fields with the same
schema, such as `price` and `tax`, are two wrong fields. If the value holds
one pair at several places, such as an address for billing and for
shipping, its wrong field is one finding at each location: with the
strongest status it has at any of those places, at the first of them in
canonical order.

**Shared schemas and schemas that contain themselves.** A pair of schemas is
the source and the target after following their references. It has one
result wherever it is reached. A pair leads to the pairs that the rules
compare inside it: each alternative of its source with its target, the
items of two lists, and the values at each key of two objects. It also
leads to whatever those pairs lead to. Two pairs lead to each other if
each leads to the other, and a pair can lead to itself. Pairs that lead to
each other form a circle, such as two trees with `left` and `right`.

Inside a pair of a circle, every pair of that circle counts as unknown,
itself included. That is `CHECK_SCHEMA`, and the run checks it. A pair
outside the circle is compared in full, and the pair keeps its other
findings. So the result of a pair depends on the lock alone, and never on
which pair is asked first or on what was asked before.

Take `P`, `Q` and `R`, where each holds the next in a field and `R` holds
`P`, and only `Q` has a field of the wrong type. A binding to `Q` is
rejected for that field. A binding to `P` or `R` compiles with
`CHECK_SCHEMA`, because `Q` is not compared inside them. A schema outside
the circle with a field of `Q` is rejected.

The work is one reading and one comparison for each pair, however many
ways lead through shared schemas.

A literal has exactly the fields and values that are written. An object in a
binding is closed, all its fields are required, and each is compared at its
own location.

A list in a binding has the entries that are written. If the target has
`items` and is a list as in rule 3, each entry is compared with `items` at
its own location, and the finding keeps its status because the entry is
always there. Otherwise rule 5 decides for the list as a whole. To a read,
such a list is a list whose items nothing describes.

Both branches of a `choose` must fit, each at its own location. That holds
wherever the `choose` stands in a value that the binding builds: as the
whole binding, in a field or in an entry, at any depth, and inside another
branch. The target of a field or an entry is handed down only where rule 4
or the rule for a written list compares part by part. The list of a
`project` may be empty, so rule 3 turns a body that does not fit, or one
branch of a `choose` in it, into one `CHECK_ITEMS`.

| Code | `incompatible` | `runtime` |
| --- | --- | --- |
| `TYPE_MISMATCH` | No common type | See above |
| `MISSING_PATH` | The path cannot exist | |
| `OPTIONAL_PATH`, `CHECK_PATH` | | The path is optional, or nothing describes it |
| `MISSING_PROPERTY` | A closed source lacks a required field | See above |
| `EXTRA_PROPERTY` | A closed target gets a field that is always present | The field is optional |
| `OPTIONAL_PROPERTY`, `CHECK_PROPERTY` | | A required field is optional in the source, or an open source leaves it undescribed |
| `CHECK_ITEMS`, `CHECK_SCHEMA` | | Rules 3 and 5 |
| `UNLOCKED_SCHEMA` | The lock has no such schema | |
| `WRONG_FIELDS` | The document has several findings | |
| `CHECK_STATE` | | A loop result may not fit as the next input |
| `MISSING_ERROR_EDGE` | A declared error has no `error` edge | |
| `UNKNOWN_CASE`, `INCOMPLETE_ROUTE` | See below | |
| `INVALID_BUSINESS_KEY`, `INVALID_RECONCILE` | A [write contract](writes.md) contradicts itself | As `CHECK_BUSINESS_KEY`, `CHECK_RECONCILE` |
| `UNDECLARED_EFFECT` | A workflow calls an operation with [stronger effects](writes.md#what-an-answer-proves) than it provides | |

**Known sets.** A `route` knows its possible values if its schema, after
following `$ref`, has a string `const`, an `enum` of strings only, or
`anyOf` or `oneOf` in which every alternative is a known set. A case outside
the set is an `UNKNOWN_CASE`. Without `else`, a set that is not known or not
covered is an `INCOMPLETE_ROUTE`. A schema that takes more than 64 steps in
a row at one value, or that returns to itself there, is not a known set.

[checking.json](../conformance/checking.json) has a case for each rule in
`bindings`, `combines` and `sets`, the scope after each kind of step, and a
rejected document for each code with every finding. Each case in `bindings`
has the same result on a checker of its own and after any other case.
`schemas` has a workflow for each schema that is refused, and for schemas
that compile and run. It has every keyword of a step at 64 and at 65 steps
and in a schema that names itself, and circles at the limit, with and
without a way out. `faults` has runs that end with an
[evaluation fault](outcomes.md#evaluation-faults), over the operations in
`catalog`. `levels` has histories with values at and beyond the
[depth of a value](outcomes.md#depth-of-a-value). A run there with a
`catalog` of its own was compiled with that one. The file itself is nested
132 levels deep, because it holds values beyond the limit. A JSON reader
with a limit of 128 levels cannot open it.
[sizes.json](../conformance/sizes.json) has the same for the
[size of a value](outcomes.md#size-of-a-value), with large values written
as a short description. The codes for contracts
are in
[writes.json](../conformance/writes.json) and
[checks.json](../conformance/checks.json). Regenerate it with
`node tools/checking-example.mjs`.

## Warnings

| Code | What it points at | What to do |
| --- | --- | --- |
| `CONSTANT_DECISION` | A decision on a literal | Remove the decision or read a value |
| `SAME_TARGET` | All edges of a step lead to one step and nothing reads which was taken | Handle the edges separately, or read the outcome |
| `UNCHECKED_COLLECT` | A `collect` result is returned or written although no decision looked for failed members | Check the members, then decide |
| `APPROVAL_SUBJECT` | A result returned after an approval was not in its subject | Approve what you return |
| `WRITE_IN_REQUIRE_ALL` | A stopped join over writes, where [timing decides which had started](outcomes.md#several-failures-in-one-join) | Read the member list and undo, or use `collect` |
| `NO_BUSINESS_KEY` | A write in a 1.2.0 workflow without a [business key](writes.md) | Declare `businessKey` in the contract |
| `UNREACHABLE_ELSE` | Every value of a route has a case | Remove `else`, so a new value is a compile error |

`APPROVAL_SUBJECT` is a heuristic. It compares pointers and does not know
whether two results have the same content.

## Endings

There is one line for each `return` and `fail` step. Another line shows each
call where a provider fault ends the run because it has no `fault` edge.

```text
serviceFailed   FAIL unavailable   always: validatePayment   may: recordOrder, printReceipt, ...   FAIL_AFTER_WRITE
paymentFailed   FAIL declined   always: nothing   may: nothing
```

`always` lists calls that completed on every path to this ending. `may` lists
calls that completed on some paths, and calls whose own result is uncertain.
Those are the members of a map, parallel or loop that did not succeed as a
whole, and any call that ended with a provider fault. A declared error of a
single call counts as not completed.

`FAIL_AFTER_WRITE` marks an ending without a result after a write may have
completed. The caller sees a failure, but something has changed. There are
two ways to act on it.

- Add a compensating call on that route, such as a refund, before the
  failing step.
- Return a payload that says what was completed. `/steps/name/outcome` and
  `/entry` provide the facts.

The report uses sets per step and does not list paths, so its cost does not
grow with the number of paths.

## Examples

[reports.json](../conformance/reports.json) holds the results for every
example workflow. Regenerate it with `node tools/check.mjs --examples`. A new
unproven binding or warning then shows up in review. The advanced example has
two expected warnings. It returns collected errors unchecked, and its approval
covers a different result than the one returned. It is a published 1.1.0
example and stays as it is.
