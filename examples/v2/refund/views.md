# Support: pictures

Drawn from [`sops.yaml`](sops.yaml) by `node tools/v2/render-views.mjs`. This page is generated: do not edit it.

A picture adds nothing to the document. The pictures of the system, the procedures and the decisions show what can happen. The picture of a run shows what did happen.

## The system

Who is in the system, who asks whom for what, and what each unit keeps.

```mermaid
flowchart LR
  n1(["Host"])
  subgraph n2["Support"]
    n3["Refund desk"]
    n4["Order system"]
    n5["Assistant"]
    n6["Team lead"]
    n7["Payment service"]
    n8["Mailer"]
    n9[("limit (must be given)")]
    n10[("orders (must be given)")]
  end
  n3 --- n9
  n4 --- n10
  n1 ==>|"Handle refund"| n3
  n3 -->|"Find order"| n4
  n3 -->|"Propose decision"| n5
  n3 -->|"Approve refund"| n6
  n3 -->|"Pay refund"| n7
  n3 -->|"Find refund"| n7
  n3 -.->|"Send message"| n8
  classDef given fill:#fff6d6,stroke:#b7791f,color:#1c1c1c
  class n9,n10 given
  classDef outside fill:#eef2f7,stroke:#64748b,color:#1c1c1c,stroke-dasharray:4 3
  class n1 outside
```

A thick arrow is asked by the host, the place where the system runs. A solid arrow asks and waits for the answer. A dotted arrow tells and does not wait. A cylinder is kept from one run to the next, and a yellow one must be given before the first run. A red box is a procedure that nobody executes, or a thing the check has a finding at.

## Procedures

A diamond is a decision: a step with more than one way out. A dotted arrow is the way a step takes when it fails, or when no answer comes in time. A step that fails and names no such way ends the procedure with an error.

### Handle refund

`org.example.handle-refund`, executed by Refund desk. Decides a refund request, pays it when it is accepted, and tells the customer. [Line 17](sops.yaml#L17).

```mermaid
flowchart TB
  n1[["start: Find order (Order system)"]]
  n2[["draft: Propose decision (Assistant)"]]
  n3{"sort"}
  n4[["approve: Approve refund (Team lead) - waits at most 3 days"]]
  n5{"approved"}
  n6("declined")
  n7["unanswered"]
  n8("refuse")
  n9[["pay: Pay refund (Payment service) - waits at most 1 minute"]]
  n10[["settle: Find refund (Payment service)"]]
  n11{"found"}
  n12[["again: Pay refund (Payment service)"]]
  n13>"tell: Send message (Mailer), no wait"]
  n14(("end"))
  n1 --> n2
  n2 --> n3
  n3 -->|"refuse"| n8
  n3 -->|"approve"| n4
  n3 -->|"pay"| n9
  n4 --> n5
  n4 -.->|"fails, or no answer in 3 days"| n7
  n5 -->|"pay"| n9
  n5 -->|"declined"| n6
  n6 --> n13
  n7 --> n13
  n8 --> n13
  n9 --> n13
  n9 -.->|"fails, or no answer in 1 minute"| n10
  n10 --> n11
  n11 -->|"tell"| n13
  n11 -->|"again"| n12
  n12 --> n13
  n13 --> n14
```

### Find order

`org.example.find-order`, executed by Order system. Gives the order with a given number. [Line 136](sops.yaml#L136).

```mermaid
flowchart TB
  n1["start"]
  n2(("end"))
  n1 --> n2
```

### Propose decision

`org.example.propose-decision`, executed by Assistant. Proposes to refund or to refuse, with an amount and a reason. [Line 164](sops.yaml#L164).

```mermaid
flowchart TB
  n1["start"]
  n2(("end"))
  n1 --> n2
```

### Approve refund

`org.example.approve-refund`, executed by Team lead. Says yes or no to a proposed refund. [Line 191](sops.yaml#L191).

```mermaid
flowchart TB
  n1["start"]
  n2(("end"))
  n1 --> n2
```

### Pay refund

`org.example.pay-refund`, executed by Payment service. Pays an amount back to the card of an order. [Line 217](sops.yaml#L217).

```mermaid
flowchart TB
  n1["start"]
  n2(("end"))
  n1 --> n2
```

### Find refund

`org.example.find-refund`, executed by Payment service. Says whether a refund was paid for an order. [Line 235](sops.yaml#L235).

```mermaid
flowchart TB
  n1["start"]
  n2(("end"))
  n1 --> n2
```

### Send message

`org.example.send-message`, executed by Mailer. Sends the outcome of a request to the customer. [Line 263](sops.yaml#L263).

```mermaid
flowchart TB
  n1["start"]
  n2(("end"))
  n1 --> n2
```

## Decisions

What each decision is taken on, where each of those comes from, and where the decision can lead.

### Decides who must confirm the proposal.

`org.example.handle-refund.sort`, taken by Refund desk. [Line 35](sops.yaml#L35).

Rule: Returns `refuse` when the proposal refuses, `pay` when the amount is at most the limit, and `approve` when it is above. The limit is set by the business. An amount equal to the limit needs no approval.

```mermaid
flowchart LR
  n1{"Decides who must confirm the proposal. (Refund desk)"}
  n2[/"proposal at /data/proposal"/]
  n3[["draft: Propose decision (Assistant)"]]
  n4[("limit (must be given)")]
  n5("refuse")
  n6("approve")
  n7("pay")
  n2 --> n1
  n3 --> n2
  n4 --> n1
  n1 ==> n5
  n1 ==> n6
  n1 ==> n7
  classDef given fill:#fff6d6,stroke:#b7791f,color:#1c1c1c
  class n4 given
```

### Decides what follows the answer of the team lead.

`org.example.handle-refund.approved`, taken by Refund desk. [Line 53](sops.yaml#L53).

Rule: Returns `pay` when the approval says yes, and `declined` when it says no.

```mermaid
flowchart LR
  n1{"Decides what follows the answer of the team lead. (Refund desk)"}
  n2[/"approval at /data/approval"/]
  n3[["approve: Approve refund (Team lead)"]]
  n4("pay")
  n5("declined")
  n2 --> n1
  n3 --> n2
  n1 ==> n4
  n1 ==> n5
```

### Decides whether the refund must be paid again.

`org.example.handle-refund.found`, taken by Refund desk. [Line 91](sops.yaml#L91).

Rule: Returns `tell` when a refund was found, and `again` when none was found.

```mermaid
flowchart LR
  n1{"Decides whether the refund must be paid again. (Refund desk)"}
  n2[/"payment at /data/payment"/]
  n3[["pay: Pay refund (Payment service)"]]
  n4[["settle: Find refund (Payment service)"]]
  n5("tell")
  n6("again")
  n2 --> n1
  n3 --> n2
  n4 --> n2
  n1 ==> n5
  n1 ==> n6
```

## One run

Read from the log of a run. An open arrowhead tells and does not wait.

### A refund above the limit is approved by the team lead and paid

```mermaid
sequenceDiagram
  actor n1 as Host
  participant n2 as Refund desk
  participant n3 as Order system
  participant n4 as Assistant
  participant n5 as Team lead
  participant n6 as Payment service
  participant n7 as Mailer
  n1->>n2: Handle refund
  n2->>n3: Find order
  n2->>n4: Propose decision
  Note over n2: decided sort: approve
  n2->>n5: Approve refund
  Note over n2: decided approved: pay
  n2->>n6: Pay refund
  n2-)n7: Send message
```

## Other formats

| File | Holds |
| --- | --- |
| [`org.example.handle-refund.bpmn`](org.example.handle-refund.bpmn) | Handle refund as BPMN 2.0, for a process modelling tool. |
