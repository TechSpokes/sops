# Concept

A concept is a unit of meaning.

It is an entity because it is different from its surroundings: it can be told
apart from everything around it.

## What a concept holds

**`id`** identifies the concept. It must be unique among concepts. Ideally it
is a reverse domain name, such as `org.example.coffee.beverage`. Anyone working
with concepts may define their own form of id and their own way of resolving
it, in whatever type their system needs.

**`name`** allows referring to the concept by name. It must be unique among
concepts, so that no two concepts share a name.

**`definition`** defines the concept in plain language. It can be as long as it
needs to be. It is good when it is a simple phrase that clearly defines the
concept.

**`details`** clarifies the definition, or brings the additional context needed
to operate with the concept. Information that does not fit the definition
belongs here. Optional, recommended.

**`schema`** is a reference to the OpenAPI schema that shows how the concept
can be represented as data. Optional, recommended.

## The schema reference

The reference is an object with `$ref`, as OpenAPI writes its own references.
It follows the OpenAPI rules for resolving a reference.

If the schema is in the same file, the reference is local:

```yaml
schema: { $ref: '#/components/schemas/Beverage' }
```

If the schema is in an external file, the reference goes to that file:

```yaml
schema: { $ref: 'schemas.yaml#/components/schemas/Beverage' }
```

## Example

```yaml
id: org.example.coffee.beverage
name: Beverage
definition: A drink the shop prepares and sells to a customer.
details: |
  Covers hot and cold drinks. Does not cover food or merchandise.
  Sizes are small, medium and large.
schema: { $ref: 'schemas.yaml#/components/schemas/Beverage' }
```
