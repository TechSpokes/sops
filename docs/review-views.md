# Repeated review

Possible paths in the definition. Individual execution traces are separate.

The map is collapsed. Its label gives the possible item count and join policy.

## Control flow

```mermaid
flowchart LR
  s_assemble["Editor : Assemble findings"]
  s_review["Reviewer : Check requirements (0..N, requireAll)"]
  s_unresolved["Coordinator : Request review"]
  s_review -->|"error"| s_unresolved
  s_review -->|"success"| s_assemble
```

## Data lineage

```mermaid
flowchart LR
  input["Workflow input"]
  s_assemble["Editor : Assemble findings"]
  s_review["Reviewer : Check requirements (0..N, requireAll)"]
  input -->|"requirements"| s_review
  input -->|"title"| s_assemble
  s_review -->|"output"| s_assemble
```

## Required ports

```mermaid
flowchart LR
  p_publisher["Port : publisher"]
  p_reviewer["Port : reviewer"]
  s_assemble["Editor : Assemble findings"]
  s_review["Reviewer : Check requirements (0..N, requireAll)"]
  s_assemble -->|"requires"| p_publisher
  s_review -->|"requires"| p_reviewer
```

## Step definitions

| Step | Owner | Source |
| --- | --- | --- |
| Assemble findings | Editor | [s_assemble](../examples/graphs/review.json#L15) |
| Check requirements | Reviewer | [s_review](../examples/graphs/review.json#L4) |
| Request review | Coordinator | [s_unresolved](../examples/graphs/review.json#L26) |
