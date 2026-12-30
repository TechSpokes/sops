# Customer sync: pictures

Drawn from [`sops.yaml`](sops.yaml) by `node tools/v2/render-views.mjs`. This page is generated: do not edit it.

A picture adds nothing to the document. The pictures of the system, the procedures and the decisions show what can happen. The picture of a run shows what did happen.

## The system

Who is in the system, who asks whom for what, and what each unit keeps.

```mermaid
flowchart LR
  n1(["Host"])
  subgraph n2["Customer sync"]
    n3["Sync job"]
    n4["Sales system"]
    n5["Billing system"]
    n6["Mailer"]
    n7[("last-sync")]
  end
  n3 --- n7
  n1 ==>|"Sync customers"| n3
  n3 -->|"List changed customers"| n4
  n3 -->|"Save customer"| n5
  n3 -.->|"Send report"| n6
  classDef outside fill:#eef2f7,stroke:#64748b,color:#1c1c1c,stroke-dasharray:4 3
  class n1 outside
```

A thick arrow is asked by the host, the place where the system runs. A solid arrow asks and waits for the answer. A dotted arrow tells and does not wait. A cylinder is kept from one run to the next, and a yellow one must be given before the first run. A red box is a procedure that nobody executes, or a thing the check has a finding at.

## Procedures

A diamond is a decision: a step with more than one way out. A dotted arrow is the way a step takes when it fails, or when no answer comes in time. A step that fails and names no such way ends the procedure with an error.

### Sync customers

`org.example.sync-customers`, executed by Sync job. Copies every customer changed since the last sync, page by page. [Line 19](sops.yaml#L19).

```mermaid
flowchart TB
  n1["start"]
  n2[["fetch: List changed customers (Sales system)"]]
  n3[["copy: Save customer (Billing system) - once per item of /data/customers, 5 at a time"]]
  n4["count"]
  n5{"more"}
  n6["mark"]
  n7>"report: Send report (Mailer), no wait"]
  n8(("end"))
  n1 --> n2
  n2 --> n3
  n3 --> n4
  n4 --> n5
  n5 -->|"fetch"| n2
  n5 -->|"mark"| n6
  n6 --> n7
  n7 --> n8
```

### List changed customers

`org.example.list-changed-customers`, executed by Sales system. Gives one page of the customers changed since a given time. [Line 96](sops.yaml#L96).

```mermaid
flowchart TB
  n1["start"]
  n2(("end"))
  n1 --> n2
```

### Save customer

`org.example.save-customer`, executed by Billing system. Creates or updates one customer, and says so. A customer the billing system refuses is a result, not an error. [Line 123](sops.yaml#L123).

```mermaid
flowchart TB
  n1["start"]
  n2["refused"]
  n3(("end"))
  n1 --> n3
  n1 -.->|"fails"| n2
  n2 --> n3
```

### Send report

`org.example.send-report`, executed by Mailer. Sends the result of a sync to the people who watch it. [Line 158](sops.yaml#L158).

```mermaid
flowchart TB
  n1["start"]
  n2(("end"))
  n1 --> n2
```

## Decisions

What each decision is taken on, where each of those comes from, and where the decision can lead.

### Decides whether another page must be fetched.

`org.example.sync-customers.more`, taken by Sync job. [Line 57](sops.yaml#L57).

Rule: Returns `fetch` when there is a next page, and `mark` when there is none.

```mermaid
flowchart LR
  n1{"Decides whether another page must be fetched. (Sync job)"}
  n2[/"next at /data/next"/]
  n3[["fetch: List changed customers (Sales system)"]]
  n4("fetch")
  n5("mark")
  n2 --> n1
  n3 --> n2
  n1 ==> n4
  n1 ==> n5
```

## One run

Read from the log of a run. An open arrowhead tells and does not wait.

### Three changed customers are copied, and one of them is refused

```mermaid
sequenceDiagram
  actor n1 as Host
  participant n2 as Sync job
  participant n3 as Sales system
  participant n4 as Billing system
  participant n5 as Mailer
  n1->>n2: Sync customers
  n2->>n3: List changed customers
  n2->>n4: Save customer
  n2->>n4: Save customer
  Note over n2: decided more: fetch
  n2->>n3: List changed customers
  n2->>n4: Save customer
  Note over n2: decided more: mark
  n2-)n5: Send report
```

## Other formats

| File | Holds |
| --- | --- |
| [`org.example.sync-customers.bpmn`](org.example.sync-customers.bpmn) | Sync customers as BPMN 2.0, for a process modelling tool. Step copy works on 5 at the same time. BPMN says one after the other or all at once: the number is kept in the documentation of the step. |
