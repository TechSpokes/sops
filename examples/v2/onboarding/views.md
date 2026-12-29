# Company: pictures

Drawn from [`sops.yaml`](sops.yaml) by `node tools/v2/render-views.mjs`. This page is generated: do not edit it.

A picture adds nothing to the document. The pictures of the system, the procedures and the decisions show what can happen. The picture of a run shows what did happen.

## The system

Who is in the system, who asks whom for what, and what each unit keeps.

```mermaid
flowchart LR
  n1(["Host"])
  subgraph n2["Company"]
    n3["People team"]
    n4["IT"]
    n5["Finance"]
    n6["Mailer"]
    n7[("accounts")]
    n8[("payroll")]
  end
  n4 --- n7
  n5 --- n8
  n1 ==>|"Onboard employee"| n3
  n3 -->|"Create account"| n4
  n3 -->|"Prepare laptop"| n4
  n3 -->|"Enroll in payroll"| n5
  n3 -.->|"Send welcome"| n6
  classDef outside fill:#eef2f7,stroke:#64748b,color:#1c1c1c,stroke-dasharray:4 3
  class n1 outside
```

A thick arrow is asked by the host, the place where the system runs. A solid arrow asks and waits for the answer. A dotted arrow tells and does not wait. A cylinder is kept from one run to the next, and a yellow one must be given before the first run. A red box is a procedure that nobody executes, or a thing the check has a finding at.

## Procedures

A diamond is a decision: a step with more than one way out. A dotted arrow is the way a step takes when it fails, or when no answer comes in time. A step that fails and names no such way ends the procedure with an error.

### Onboard employee

`org.example.onboard-employee`, executed by People team. Gets the account, the laptop and the pay of a new employee ready, and welcomes them on the first day. [Line 18](sops.yaml#L18).

```mermaid
flowchart TB
  n1[["start: Create account (IT) + Prepare laptop (IT) + Enroll in payroll (Finance) - all at the same time - waits at most 14 days"]]
  n2["wait"]
  n3>"welcome: Send welcome (Mailer), no wait"]
  n4(("end"))
  n5(("error"))
  n1 --> n2
  n1 -.->|"fails, or no answer in 14 days"| n5
  n2 --> n3
  n3 --> n4
  classDef missing fill:#fde8e8,stroke:#c0392b,color:#7b1d1d
  class n5 missing
```

### Create account

`org.example.create-account`, executed by IT. Creates the account of an employee. [Line 70](sops.yaml#L70).

```mermaid
flowchart TB
  n1["start"]
  n2(("end"))
  n1 --> n2
```

### Prepare laptop

`org.example.prepare-laptop`, executed by IT. Gets a laptop ready for an employee. [Line 90](sops.yaml#L90).

```mermaid
flowchart TB
  n1["start"]
  n2(("end"))
  n1 --> n2
```

### Enroll in payroll

`org.example.enroll-in-payroll`, executed by Finance. Adds an employee to the payroll. [Line 118](sops.yaml#L118).

```mermaid
flowchart TB
  n1["start"]
  n2(("end"))
  n1 --> n2
```

### Send welcome

`org.example.send-welcome`, executed by Mailer. Sends the welcome message to a new employee. [Line 146](sops.yaml#L146).

```mermaid
flowchart TB
  n1["start"]
  n2(("end"))
  n1 --> n2
```

## One run

Read from the log of a run. An open arrowhead tells and does not wait.

### A new employee is set up and welcomed

```mermaid
sequenceDiagram
  actor n1 as Host
  participant n2 as People team
  participant n3 as IT
  participant n4 as Finance
  participant n5 as Mailer
  n1->>n2: Onboard employee
  n2->>n3: Create account
  n2->>n3: Prepare laptop
  n2->>n4: Enroll in payroll
  n2-)n5: Send welcome
```

## Other formats

| File | Holds |
| --- | --- |
| [`org.example.onboard-employee.bpmn`](org.example.onboard-employee.bpmn) | Onboard employee as BPMN 2.0, for a process modelling tool. Step start calls 3 procedures. It is one collapsed activity, and the procedures are named in its documentation. |
