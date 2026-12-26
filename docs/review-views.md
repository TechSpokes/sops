# Repeated review

Generated from the [review graph](../examples/graphs/review.json). These are possible paths, not a run trace.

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
