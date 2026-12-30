# Support request

Possible paths in the definition. Individual execution traces are separate.

Each case of a route is one edge. The entry record reads from every step that leads to its reader.

## Control flow

```mermaid
flowchart TB
  s_answer["workflow : desk"]
  s_choose["workflow : route"]
  s_classify["workflow : triage"]
  s_explain["workflow : desk"]
  s_refund["workflow : payments"]
  s_refunded["workflow : return"]
  s_refused["workflow : route"]
  s_replied["workflow : return"]
  s_unresolved["workflow : fail"]
  s_answer -->|"error"| s_unresolved
  s_answer -->|"fault"| s_unresolved
  s_answer -->|"success"| s_replied
  s_choose -->|"case complaint"| s_answer
  s_choose -->|"case question"| s_answer
  s_choose -->|"case refund"| s_refund
  s_classify -->|"error"| s_unresolved
  s_classify -->|"fault"| s_unresolved
  s_classify -->|"success"| s_choose
  s_explain -->|"error"| s_unresolved
  s_explain -->|"fault"| s_unresolved
  s_explain -->|"success"| s_replied
  s_refund -->|"error"| s_refused
  s_refund -->|"fault"| s_unresolved
  s_refund -->|"success"| s_refunded
  s_refused -->|"case declined"| s_explain
  s_refused -->|"case unavailable"| s_unresolved
```

## Data lineage

```mermaid
flowchart LR
  input["Workflow input"]
  s_answer["workflow : desk"]
  s_choose["workflow : route"]
  s_classify["workflow : triage"]
  s_explain["workflow : desk"]
  s_refund["workflow : payments"]
  s_refunded["workflow : return"]
  s_refused["workflow : route"]
  s_replied["workflow : return"]
  s_unresolved["workflow : fail"]
  input -->|"amount"| s_refund
  input -->|"message"| s_classify
  input -->|"order"| s_answer
  input -->|"order"| s_explain
  input -->|"order"| s_refund
  s_answer -->|"entry.edge"| s_unresolved
  s_answer -->|"entry.step"| s_unresolved
  s_answer -->|"entry.value.ticket"| s_replied
  s_classify -->|"entry.edge"| s_unresolved
  s_classify -->|"entry.step"| s_unresolved
  s_classify -->|"output.label"| s_choose
  s_explain -->|"entry.edge"| s_unresolved
  s_explain -->|"entry.step"| s_unresolved
  s_explain -->|"entry.value.ticket"| s_replied
  s_refund -->|"entry.edge"| s_unresolved
  s_refund -->|"entry.step"| s_unresolved
  s_refund -->|"outcome.code"| s_refused
  s_refund -->|"outcome.value.reason"| s_explain
  s_refund -->|"output.receipt"| s_refunded
  s_refused -->|"entry.edge"| s_unresolved
  s_refused -->|"entry.step"| s_unresolved
```

## Required ports

```mermaid
flowchart LR
  p_desk["Port : desk"]
  p_payments["Port : payments"]
  p_triage["Port : triage"]
  s_answer["workflow : desk"]
  s_classify["workflow : triage"]
  s_explain["workflow : desk"]
  s_refund["workflow : payments"]
  s_answer -->|"requires"| p_desk
  s_classify -->|"requires"| p_triage
  s_explain -->|"requires"| p_desk
  s_refund -->|"requires"| p_payments
```

## Step definitions

| Step | Owner | Source |
| --- | --- | --- |
| desk | workflow | [s_answer](../examples/support/workflow.yaml#L56) |
| route | workflow | [s_choose](../examples/support/workflow.yaml#L29) |
| triage | workflow | [s_classify](../examples/support/workflow.yaml#L22) |
| desk | workflow | [s_explain](../examples/support/workflow.yaml#L47) |
| payments | workflow | [s_refund](../examples/support/workflow.yaml#L35) |
| return | workflow | [s_refunded](../examples/support/workflow.yaml#L62) |
| route | workflow | [s_refused](../examples/support/workflow.yaml#L42) |
| return | workflow | [s_replied](../examples/support/workflow.yaml#L64) |
| fail | workflow | [s_unresolved](../examples/support/workflow.yaml#L67) |
