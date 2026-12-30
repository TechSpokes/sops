# Workshop: pictures

Drawn from [`sops.yaml`](sops.yaml) by `node tools/v2/render-views.mjs`. This page is generated: do not edit it.

A picture adds nothing to the document. The pictures of the system, the procedures and the decisions show what can happen. The picture of a run shows what did happen.

## The system

Who is in the system, who asks whom for what, and what each unit keeps.

```mermaid
flowchart LR
  n1(["Host"])
  subgraph n2["Workshop"]
    n3["Desk"]
    n4["Mechanic"]
    n5[("limit (must be given)")]
  end
  n3 --- n5
  n1 ==>|"Repair bicycle"| n3
  n3 -->|"Estimate repair"| n4
  n3 -->|"org.example.accept-price"| n1
  n3 -->|"Do repair"| n4
  n3 -.->|"org.example.tell-customer"| n1
  classDef given fill:#fff6d6,stroke:#b7791f,color:#1c1c1c
  class n5 given
  classDef outside fill:#eef2f7,stroke:#64748b,color:#1c1c1c,stroke-dasharray:4 3
  class n1 outside
```

A thick arrow is asked by the host, the place where the system runs. A solid arrow asks and waits for the answer. A dotted arrow tells and does not wait. A cylinder is kept from one run to the next, and a yellow one must be given before the first run. A red box is a procedure that nobody executes, or a thing the check has a finding at.

## Procedures

A diamond is a decision: a step with more than one way out. A dotted arrow is the way a step takes when it fails, or when no answer comes in time. A step that fails and names no such way ends the procedure with an error.

### Repair bicycle

`org.example.repair-bicycle`, executed by Desk. Finds out what a repair costs, has it done when it is accepted, and tells the customer. [Line 24](sops.yaml#L24).

```mermaid
flowchart TB
  n1[["start: Estimate repair (Mechanic)"]]
  n2{"sort"}
  n3[["ask: org.example.accept-price (outside) - waits at most 7 days"]]
  n4{"answered"}
  n5[["repair: Do repair (Mechanic)"]]
  n6>"tell: org.example.tell-customer (outside), no wait"]
  n7(("end"))
  n1 --> n2
  n2 -->|"repair"| n5
  n2 -->|"ask"| n3
  n3 --> n4
  n3 -.->|"fails, or no answer in 7 days"| n6
  n4 -->|"repair"| n5
  n4 -->|"tell"| n6
  n5 --> n6
  n6 --> n7
```

### Estimate repair

`org.example.estimate-repair`, executed by Mechanic. Says what the repair of a bicycle costs. [Line 95](sops.yaml#L95).

```mermaid
flowchart TB
  n1["start"]
  n2(("end"))
  n1 --> n2
```

### Do repair

`org.example.do-repair`, executed by Mechanic. Repairs a bicycle. [Line 112](sops.yaml#L112).

```mermaid
flowchart TB
  n1["start"]
  n2(("end"))
  n1 --> n2
```

## Decisions

What each decision is taken on, where each of those comes from, and where the decision can lead.

### Decides whether the customer must be asked.

`org.example.repair-bicycle.sort`, taken by Desk. [Line 36](sops.yaml#L36).

Rule: Returns `repair` when the price is at most the limit, and `ask` when it is above. The limit is set by the owner of the workshop. A price equal to the limit needs no question.

```mermaid
flowchart LR
  n1{"Decides whether the customer must be asked. (Desk)"}
  n2[/"price at /data/price"/]
  n3[["start: Estimate repair (Mechanic)"]]
  n4[("limit (must be given)")]
  n5("repair")
  n6("ask")
  n2 --> n1
  n3 --> n2
  n4 --> n1
  n1 ==> n5
  n1 ==> n6
  classDef given fill:#fff6d6,stroke:#b7791f,color:#1c1c1c
  class n4 given
```

### Decides what follows the answer of the customer.

`org.example.repair-bicycle.answered`, taken by Desk. [Line 56](sops.yaml#L56).

Rule: Returns `repair` when the customer accepted, and `tell` when not.

```mermaid
flowchart LR
  n1{"Decides what follows the answer of the customer. (Desk)"}
  n2[/"accepted at /data/accepted"/]
  n3[["ask: org.example.accept-price (nobody)"]]
  n4("repair")
  n5("tell")
  n2 --> n1
  n3 --> n2
  n1 ==> n4
  n1 ==> n5
```

## One run

Read from the log of a run. An open arrowhead tells and does not wait.

### A price above the limit is accepted, and the bicycle is repaired

```mermaid
sequenceDiagram
  actor n1 as Host
  participant n2 as Desk
  participant n3 as Mechanic
  n1->>n2: Repair bicycle
  n2->>n3: Estimate repair
  Note over n2: decided sort: ask
  Note over n2: decided answered: repair
  n2->>n3: Do repair
```

## Other formats

| File | Holds |
| --- | --- |
| [`org.example.repair-bicycle.bpmn`](org.example.repair-bicycle.bpmn) | Repair bicycle as BPMN 2.0, for a process modelling tool. |
