# Rules for an engine of 1.2.0

This page is for whoever builds an engine or a host for 1.2.0 plans. An
author of a workflow reads [workflow 1.2](outcomes.md) and
[safe writes](writes.md). The text here was moved from those two pages
and says what an engine does where a workflow or an answer is wrong.
[What an engine must pass](vectors.md) lists the vectors.

## Evaluation faults

An evaluation fault is an error in the workflow itself, found when a step is
due. The run ends as `terminated` with `{fault: "evaluation", step, code}`,
and with `findings` if the bindings of the step are at fault. Nothing is sent
for that step, and the receipts verified before it stay in the history.

| Code | What the step found |
| --- | --- |
| `MISSING_VALUE` | A read of a value that is absent |
| `EXPECTED_BOOLEAN` | A condition that is not a boolean |
| `EXPECTED_STRING` | A route key that is not a string |
| `EXPECTED_ARRAY`, `EXPECTED_LIST`, `EXPECTED_LISTS` | A list was needed for `project`, `map` or an aggregate |
| `INVALID_STATE` | A seed or a combined state that the schema of the aggregate refuses |
| `INVALID_CORRELATION` | A wait key that is not a string or is empty |
| `INVALID_BUSINESS_KEY` | A business key that is absent from the input, not a string or empty |
| `INVALID_BINDING_RESULT` | A value that the schema of its target refuses |
| `VALUE_SIZE` | A value of more than [16,777,216 bytes](#size-of-a-value), which a binding would build or the step would put together |
| `WRONG_FIELDS` | Several problems in the bindings of one step |
| `MISSING_EDGE` | A result for which the plan has no edge |

**Every problem of a step.** A step of a 1.2.0 plan reads all its bindings
to the end and names every problem in `findings`, whatever its code. One
problem ends the run with its own code and a list of one. Several end it
with `WRONG_FIELDS`. So no problem hides behind another, and no order of
reading decides what is reported.

```json
{ "fault": "evaluation", "step": "both", "code": "WRONG_FIELDS", "findings": [
  { "location": "/steps/both/parallel/left/input/from", "code": "INVALID_BINDING_RESULT" },
  { "location": "/steps/both/parallel/right/input/object/id/from", "code": "MISSING_VALUE" } ] }
```

**Wrong fields.** A field is wrong if its read fails with `MISSING_VALUE`,
its `choose` condition with `EXPECTED_BOOLEAN` or its `project` source with
`EXPECTED_ARRAY`. The finding names that read, condition or source. A value
that would be [too large](#size-of-a-value) is a wrong field too, with
`VALUE_SIZE`. It is the one wrong field that hides the others inside it.

A wrong field has no value. A value with a wrong field in it has no value
either. That holds for an object or a list with such a field, for a capture,
and for the result of a `project` whose body has one. A read of a value
without one, or of anything below it, is not a further wrong field. Nothing
is read below a condition that has no value. A `project` whose source has
none still reads its captures, but not its body. So every implementation
writes the same list.

**Whole values.** A value that a binding has built is then checked as a
whole. It has one finding: the first check of its row that fails. The
finding names the location of the binding, which is its first key, such as
`/steps/go/input/from` or `/steps/end/return/object`.

| Value | Checks, in this order |
| --- | --- |
| A decision or a loop condition | `EXPECTED_BOOLEAN` |
| A route key | `EXPECTED_STRING` |
| A wait key | `INVALID_CORRELATION` |
| The input of a call, of a parallel member or of a loop | `INVALID_BINDING_RESULT` if the input schema of the operation refuses it, then `INVALID_BUSINESS_KEY` |
| The input of a map | `EXPECTED_ARRAY`, then `INVALID_BINDING_RESULT` if the input schema of the operation refuses any item, then `INVALID_BUSINESS_KEY` if any item has a wrong key |
| The input of an aggregate | `EXPECTED_LIST`, or `EXPECTED_LISTS` for `flattenOne` |
| A seed and each result of `combine` | `INVALID_STATE` |
| A result or a payload | `INVALID_BINDING_RESULT` |

A value with a wrong field in it has no value, so it is not checked. One
that would be too large is such a value. A value
that is [nested too deep](#depth-of-a-value) is refused before the checks of
its row. The key of a value that its schema refuses is not read. The input of
a map is one value, the list, so two refused items are one finding. Each
check of a map goes over the whole list before the next one starts. One
refused item is therefore `INVALID_BINDING_RESULT`, also when an item
before it has a wrong key. A result of a loop that becomes the next input
is checked like the first input, and its finding names `/steps/<step>/loop`.

**An absent key.** The two keys differ here, because they are found in
different ways. A wait key is read by a binding of the workflow. An absent
one is a failed read, a wrong field: `MISSING_VALUE` at its `from`. One that
is there and is `null`, no string or empty is `INVALID_CORRELATION`. A
business key is read by no binding. It is a member of the input that the
step has built, at the pointer of the contract. An absent one is therefore
a wrong key, `INVALID_BUSINESS_KEY`, also where the schema of the input
accepts the value without it.

Which members of a refused value its schema refuses is not part of the
fault, because two validators do not give the same reasons. A reporter
should show them beside the fault. That part is informative.

`findings` and `location` mean the same as in a
[compile finding](checking.md#every-wrong-field). A `location` is the place
in the source document. A finding of a run has no status and names no types,
because the values are in the history. Each location and code appears once.
The list is ordered by location in canonical key order with a place before
the places inside it, and then by code. The order in which members are
written or read has no influence. The bindings of a step are its input, the
inputs of all parallel members, the seed of an aggregate, a decision, a key,
a subject, a result and a payload. They are settled together. A `combine`
binding, a loop condition and a result of a loop are each settled alone.

**No edge for the result.** The compiler rejects a step that lacks an edge
for something that can happen, with `INCOMPLETE_ROUTE` or
`MISSING_ERROR_EDGE`. A plan from another source can still lack one. When a
step of a 1.2.0 plan gets a result that has no edge, the run ends with
`MISSING_EDGE` at that step. The step takes no edge, and its own receipt
stays verified.

Plans of 1.0.0 and 1.1.0 are frozen. They stop at the first problem and
report its code alone, without a list, and a missing edge remains an
internal error there.

## Numbers

A number in a value is any finite JSON number, with or without a fraction.
The schema alone decides the rest, such as `type: integer`, a range or
`multipleOf`. So a price of 12.5 under `type: number` passes everywhere.

An engine holds a number as the double nearest to its text. For digests
and sizes it writes that double as ECMAScript does: `12.5` stays `12.5`,
`1.0` is `1`, `-0` is `0` and `1e21` is `1e+21`. Two texts for the same
double are the same value.

Nothing is rounded or dropped without a trace. Three things are therefore
no part of a value of a 1.2.0 run, in a file or on the wire.

| Refused | Examples | In a file |
| --- | --- | --- |
| A number that is not finite | `1e400`, `.inf` | `INVALID_NUMBER` |
| A whole number that the double does not hold exactly | `9007199254740993`, `1e23` | `INVALID_NUMBER` |
| A key twice in one object | `{"a": 1, "a": 2}` | `DUPLICATE_KEY`, in a script `INVALID_SCRIPT` |

- A file is a workflow source or a [script](testing.md). On the wire, a
  text with one of the three is treated as text that is not JSON. An answer
  [cannot be used](#what-an-answer-proves), an input or a reply is refused,
  a report is no evidence, and a replay refuses a history that holds one
  with `INVALID_PAYLOAD`.
- A number is whole if its text has no fraction left once the exponent is
  applied, like `1e21` and `1.5e1`. It passes if the double is exactly that
  number, so `9007199254740992` and `1e21` pass. Carry any other large
  number as text.
- A fraction is the double nearest to its text.
- Two keys are the same if they are equal once their escapes are read.

**`multipleOf`.** A number is a multiple of `multipleOf` if the quotient of
the two is a whole number, where each is the decimal number that
ECMAScript writes for it. So 0.07 and 19.99 are multiples of 0.01, and
0.075 is not. Division in binary floating point answers otherwise and is
not used. Plans of 1.0.0 and 1.1.0 keep the answer of their library.

**Sources.** A number in a 1.2.0 workflow source is such a number, written
as in JSON, so a constant can be `0.5`. Where the grammar wants a whole
number, as for `maxConcurrency`, its schema says so. Sources of 1.0.0 and
1.1.0 take canonical whole numbers only. The
[standard checks](checks.md) compare any two numbers.

## Depth of a value

No value that is nested deeper than 128 levels enters a run of a 1.2.0
plan, and no binding builds one. A value that is no object and no list has
one level. An object or a list has one level more than its deepest member,
and two if it is empty. So `1` has one level, `[]` and `[1]` have two, and
127 objects or lists inside each other are the most that such a value can
have. Count without recursion, so that a value of any depth gets the same
answer from every implementation.

The limit holds for every value of the run. A deeper value fits no schema,
whatever the schema allows. The place decides what follows.

| Where | What follows |
| --- | --- |
| The output of a call, or the payload of a declared error | The answer [cannot be used](#what-an-answer-proves): `INVALID_OUTPUT` or `INVALID_ERROR` |
| A status report | It is no evidence, like one that does not fit its schema |
| The input of a run, or the value of a reply | Refused like one that does not fit its schema. The run does not start, and the reply is not recorded. A replay refuses a history that holds one with `INVALID_PAYLOAD` |
| A value that a binding built | A refused value of an [evaluation fault](#evaluation-faults), before any other check: `INVALID_STATE` for a seed or a combined state, `INVALID_BINDING_RESULT` for every other value, also for a condition, a key and an approval subject |
| A value that a step puts together | A fault of the step, `VALUE_DEPTH`, like [one that is too large](#size-of-a-value) |

A decision always has two levels. The limit is on nesting alone. The bytes
of a value have [a bound of their own](#size-of-a-value).

The result of a join holds its answers one or two levels down. So two
outputs of 128 levels are a fault of the join, and two of 127 give a list
of 128 that the next step can read whole.

Plans of 1.0.0 and 1.1.0 keep every result they have. A value of more than
128 levels is outside the portable range there, and a host may refuse it.
The reference tools end with `VALUE_DEPTH` where they cannot follow one.

## Size of a value

No value of a run of a 1.2.0 plan has more than 16,777,216 bytes. A value
of exactly that size passes, and one byte more does not. Without this
bound, a workflow that returns its input twice in every step doubles the
value until the host runs out of memory, where the run can neither go on
nor fail.

The size of a value is the number of bytes of the text that its
[digest](plans.md) is taken of. Count it as follows.

| Value | Bytes |
| --- | --- |
| `null` or `true` | 4 |
| `false` | 5 |
| A number | The characters that ECMAScript writes for it, such as `1`, `-0.5` and `1e+21` |
| A string | 2, and for each character its bytes in UTF-8, which are 1 to 4. A quote, a backslash, a backspace, a tab, a line feed, a form feed and a carriage return count 2. Every other character below U+0020 counts 6, and so does half of a surrogate pair without the other half |
| A list | 2, the size of each member, and 1 for each member after the first |
| An object | 2, for each member the size of its key as a string, 1 and the size of its value, and 1 for each member after the first |

So `{"a":[1,"é"]}` has 14 bytes. Spaces and the order of the keys do not
count. A number counts as the digest writes it and not as it arrived: `1.0`
has 1 byte, `1E3` has 4 and `1e21` has 5. The text that arrives can
therefore be shorter than the value, and a value is measured after it is
read. Count without recursion, and stop once the bound is passed.

**Text.** A text with half of a surrogate pair, in a value or in a key, has
no form in UTF-8. In a 1.2.0 plan it fits no schema, so every door refuses
it like a value that is too large. The table above counts it only so that
every value has a size.

The bound holds for every value of the run. The place decides what follows
for a larger one.

| Where | What follows |
| --- | --- |
| The output of a call, the payload of a declared error, or either from a [called workflow](children.md) | The answer [cannot be used](#what-an-answer-proves): `INVALID_OUTPUT` or `INVALID_ERROR` |
| A status report, counted as a whole | It is no evidence, like one that does not fit its schema |
| The input of a run, or the value of a reply | Refused like one that does not fit its schema. A replay refuses a history that holds one with `INVALID_PAYLOAD` |
| A decision | Refused like a signal that has not the form of one. A replay refuses a history that holds one with `WRONG_SIGNAL` |
| A value that a binding gives | A wrong field of an [evaluation fault](#evaluation-faults), `VALUE_SIZE` |
| A value that a step puts together | A fault of the step, `VALUE_SIZE` |

**Where a value enters.** The first four rows follow the rule for
[depth](#depth-of-a-value): a larger value fits no schema. A host may
accept less than the bound. It then treats a larger value in the same way,
and what it did is in the history, so a replay follows the record. The
bound is the most that any host lets in. A replay refuses a history with a
larger value, whatever the host accepted.

**Bindings.** A binding builds no value beyond the bound. Each of these is
a value of its own and is measured alone: the result of the binding, the
condition of a `choose`, the source of a `project` and each of its
captures. The bytes are added up while the value is built. A list or an
object counts its brackets, its commas and its keys when it begins. A part
counts when it has a value, and a wrong field counts nothing. For a value
without a wrong field the sum is its size.

A value is too large once the sum has passed the bound. It is then a wrong
field. Its finding has the code `VALUE_SIZE` and names the first key of
that value, such as `/steps/go/input/array` or
`/steps/end/return/project/source/array`.

- It has no value, like every wrong field, so nothing is built with it.
- Nothing inside it is reported: no other finding, and no read in the
  [trace](trace.md). So an implementation leaves the value at the bound and
  builds nothing larger, in whatever order it reads. A `project` over two
  lists inside each other is left after 16,777,216 bytes, also when it
  would have many times more.
- Alone it ends the run with the code `VALUE_SIZE` and a list of one. With
  problems in other values of the step the code is `WRONG_FIELDS`.
- The size is asked before the depth and before the checks of
  [whole values](#evaluation-faults), because the value is never built.

This bounds the memory for a value. The time that a binding takes has no
bound here: a condition, a source or a capture inside a `project` body is a
value of its own for every item.

**Values that a step puts together.** The bound and the
[limit on nesting](#depth-of-a-value) also hold for the result of a
`requireAll` or a `collect` join and for the
[progress](outcomes.md#progress-of-a-failed-loop-or-join) of a failed loop or join,
because many small answers make a large one, and a list of answers is
deeper than each. The step measures the value from its parts before it
builds it. With a value over either limit the step has no result and no
progress. The code is `VALUE_SIZE`, or `VALUE_DEPTH` for a value that is
only too deep.

- With a `fault` edge the step takes it. The outcome is `{edge: fault,
  classification: permanent, code: VALUE_SIZE}` and has no `value`. This is
  how a parent sees an evaluation fault of a [child](children.md#outcome).
- Without the edge the run ends as `terminated` with `{fault: "evaluation",
  step, code: "VALUE_SIZE"}`. It has no `findings`, because no binding is at
  fault.
- A failed join or loop takes `fault` then, also when a declared error
  decided the edge before.
- The answers of the step stay in the history. Nothing is sent again.

A handler on `fault` that reads `value` gets `MISSING_VALUE` after such a
fault, and the compiler reports the read as `OPTIONAL_PATH`. Route on
`/steps/x/outcome/code` first.

The other values that a step gives are no larger than what went in. An
aggregate gives a state that a binding built, `flattenOne` a list that is
no larger than its input, and a loop the state that it was given or
answered.

**Records.** `/steps/x/outcome` and `/entry` hold a value with a few
members beside it. They are records of the run and have no limit of their
own. A binding that reads one whole gives a value, and that value has both
limits. The bound is for each value. A run keeps one for every step that has
completed, so the scope of a step can hold many times the bound.

Plans of 1.0.0 and 1.1.0 keep every result they have. A value of more than
16,777,216 bytes is outside the portable range there, and a host may refuse
it.

## What an answer proves

Code refuses every answer that the contract does not allow. For a plan from
1.2.0 that refusal is an ordinary exit of the step, and the `effects` that
the operation declares decide what is recorded. An effect that may have
happened is never sent again without evidence. A run does not wait because
an answer could not be used, with one exception: a write of unknown fate
waits as long as its status operation answers `unknown` and no operator
settles it.

An answer that arrives complete is not a lost response, also when it cannot
be used. That is the case in both forms.

- In the success form it is not JSON, is too large or does not fit the
  output schema. It proves that the call was executed.
- In the error form it has a code that the contract does not declare, or a
  payload that does not fit the schema of its code. It proves only that the
  request arrived, so the call may have been executed.

Too large means more bytes than the host accepts, or more than
[128 levels](#depth-of-a-value) of nesting in either form. No
host accepts more than [16,777,216 bytes](#size-of-a-value). A
value that large or that deep fits no schema.

Nothing shows what happened when no answer came in time, the connection was
lost after sending, the server reported an error or the host was
interrupted. The server reported an error if the provider that the
[binding](provider-bindings.md) selects maps its answer to neither form.

| Declared `effects` | The answer cannot be used | Nothing shows what happened |
| --- | --- | --- |
| `none` or `read` | `failed`, `invalidOutput` | No effect. [Retry](writes.md#retry), or `failed`, `transient` |
| `write` with `reconcile` | `uncertain`, then the status report | `uncertain`, then the status report |
| `write` without `reconcile` | `failed`, `invalidOutput` | `uncertain` |

- `failed` means that the attempt is over and is not sent again. By itself
  it says nothing about effects. The step takes its `fault` edge, or the run
  ends without one. An answer that cannot be used has the code
  `INVALID_OUTPUT` in the success form and `INVALID_ERROR` in the error
  form, so the `fault` edge can tell them apart.
- An operation with `effects: none` or `read` changes nothing, whatever
  became of the attempt, so it never stays uncertain. The contract is the
  evidence. An answer that cannot be used is not tried again. If nothing
  shows what happened, apply the retry rule. With another attempt allowed,
  record `uncertain` and then `fencedNotStarted` with the operation of the
  plan as evidence. The next attempt keeps the effect ID. With none left,
  record `failed`, `transient` alone.
- A write with a status operation is recorded as `uncertain` and reconciled
  as after a lost response, so the report decides and can still supply the
  output. The record has the reason `invalidOutput` for both forms.
- A write without one whose answer cannot be used was executed, or may have
  been executed in the error form, and what it answered is lost. It settles
  as `failed` and is never sent again. The fault does not claim that nothing
  happened, so route on `fault` to check or undo. If nothing shows what
  happened, the effect stays `uncertain` until someone supplies evidence.
- A host may know that no byte of the request left, for example because
  the connection was refused. A write is still recorded as `uncertain`.
  With a status operation the report settles it as after a lost response,
  so every fence of such a write rests on a promise of the provider that
  replay can check. Without one the account of the host is the evidence of
  the fence, and the retry rule applies.
- An answer that says "not now", such as HTTP 429, is an answer in neither
  form, so nothing shows what happened. The provider may name a shortest
  delay. The next attempt then waits for the longer of that and the delay
  of the policy.
- The first settlement of an attempt stands. An answer that arrives later
  changes nothing in the record, also if it says something else.

A run that is asked to cancel claims nothing more, but an open attempt is
still settled by these rules. An operation that only reads is fenced by
its contract, and a write that is proved not started by its report. No
other attempt follows, and the run ends as `cancelled`. A write of unknown
fate stays `uncertain`, and the run stays `cancelling` until a report or an
operator settles it. If the write turns out to be done, the event is
recorded, no edge is taken, and the run ends as `cancelled`.

`afterAnswer` in [reconcile.mjs](../tools/reconcile.mjs) returns the events
for each case. Plans of 1.0.0 and 1.1.0 and every recorded history keep
their meaning.
