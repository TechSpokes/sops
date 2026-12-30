# Concept

A concept is a unit of meaning.

It is an entity because it is different from its surroundings: it can be told
apart from everything around it.

## What it is for

Units, procedures, steps, operations, contexts, interactions and wires are all
concepts. So whoever reads a document finds the same things at each of them:
what it is called, what it is, and what else must be known.

A program works with the `id` and the `schema`. A person or an agent works
from the `definition` and the `details`, and builds what they say. Write them
for someone who does not know the business:

- in `definition`, the one sentence that tells the thing from every other;
- in `details`, the reasons, the cases at the border, and what is not meant;
- in `schema`, what the thing looks like as data, when it is data.

## What a concept holds

### `id`

`id` identifies the concept. It must be unique among concepts. Ideally it
is a reverse domain name, such as `org.example.invoice`. Anyone working
with concepts may define their own form of id and their own way of resolving
it, in whatever type their system needs.

### `name`

`name` allows referring to the concept by name. It must be unique among
concepts, so that no two concepts share a name.

### `definition`

`definition` defines the concept in plain language. It can be as long as it
needs to be. It is good when it is a simple phrase that clearly defines the
concept.

### `details`

`details` clarifies the definition, or brings the additional context needed
to operate with the concept. Information that does not fit the definition
belongs here. Optional, recommended.

### `schema`

`schema` is a reference to the OpenAPI schema that shows how the concept
can be represented as data. Optional, recommended.

## How a schema is referred to

The reference is an object with `$ref`, as OpenAPI writes its own references.
It follows the OpenAPI rules for resolving a reference.

If the schema is in the same file, the reference is local:

```yaml
schema: { $ref: '#/components/schemas/Invoice' }
```

If the schema is in an external file, the reference goes to that file:

```yaml
schema: { $ref: 'schemas.yaml#/components/schemas/Invoice' }
```

## Example

```yaml
id: org.example.invoice
name: Invoice
definition: A request for payment sent to a buyer for goods or services supplied.
details: |
  Covers a single request for payment. Does not cover quotes or receipts.
  An invoice is issued once and is not changed afterwards.
schema: { $ref: 'schemas.yaml#/components/schemas/Invoice' }
```
