# Advanced workflow

Possible paths in the definition. Individual execution traces are separate.

The loop and named join each occupy one node. Follow each step link to see its bindings.

## Control flow

```mermaid
flowchart TB
  s_checks["workflow : parallel requireAll"]
  s_complete["workflow : return"]
  s_refine["workflow : reviewer loop up to 2"]
  s_response["workflow : wait"]
  s_review["workflow : reviewer (0..N, collect)"]
  s_route["workflow : decide"]
  s_sign["workflow : approval"]
  s_summarize["workflow : reduce"]
  s_unresolved["workflow : fail"]
  s_checks -->|"error"| s_unresolved
  s_checks -->|"success"| s_sign
  s_refine -->|"error"| s_unresolved
  s_refine -->|"exhausted"| s_unresolved
  s_refine -->|"success"| s_checks
  s_response -->|"received"| s_refine
  s_response -->|"timeout"| s_unresolved
  s_review -->|"error"| s_unresolved
  s_review -->|"success"| s_summarize
  s_route -->|"else"| s_complete
  s_route -->|"then"| s_response
  s_sign -->|"approved"| s_complete
  s_sign -->|"rejected"| s_unresolved
  s_sign -->|"timeout"| s_unresolved
  s_summarize -->|"success"| s_route
```

## Data lineage

```mermaid
flowchart LR
  input["Workflow input"]
  s_checks["workflow : parallel requireAll"]
  s_complete["workflow : return"]
  s_refine["workflow : reviewer loop up to 2"]
  s_response["workflow : wait"]
  s_review["workflow : reviewer (0..N, collect)"]
  s_route["workflow : decide"]
  s_sign["workflow : approval"]
  s_summarize["workflow : reduce"]
  input -->|"confirm"| s_route
  input -->|"requirements"| s_review
  input -->|"title"| s_response
  s_checks -->|"output"| s_sign
  s_refine -->|"output"| s_checks
  s_refine -->|"output"| s_checks
  s_response -->|"output"| s_refine
  s_review -->|"output"| s_complete
  s_review -->|"output"| s_summarize
  s_summarize -->|"output"| s_complete
```

## Required ports

```mermaid
flowchart LR
  p_reviewer["Port : reviewer"]
  s_checks["workflow : parallel requireAll"]
  s_refine["workflow : reviewer loop up to 2"]
  s_review["workflow : reviewer (0..N, collect)"]
  s_checks -->|"requires"| p_reviewer
  s_refine -->|"requires"| p_reviewer
  s_review -->|"requires"| p_reviewer
```

## Step definitions

| Step | Owner | Source |
| --- | --- | --- |
| parallel requireAll | workflow | [s_checks](../examples/workflows/advanced.yaml#L59) |
| return | workflow | [s_complete](../examples/workflows/advanced.yaml#L75) |
| reviewer loop up to 2 | workflow | [s_refine](../examples/workflows/advanced.yaml#L50) |
| wait | workflow | [s_response](../examples/workflows/advanced.yaml#L41) |
| reviewer | workflow | [s_review](../examples/workflows/advanced.yaml#L21) |
| decide | workflow | [s_route](../examples/workflows/advanced.yaml#L37) |
| approval | workflow | [s_sign](../examples/workflows/advanced.yaml#L67) |
| reduce | workflow | [s_summarize](../examples/workflows/advanced.yaml#L30) |
| fail | workflow | [s_unresolved](../examples/workflows/advanced.yaml#L80) |
