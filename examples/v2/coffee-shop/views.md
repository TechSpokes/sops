# Coffee shop: pictures

Drawn from [`sops.yaml`](sops.yaml) by `node tools/v2/render-views.mjs`. This page is generated: do not edit it.

A picture adds nothing to the document. The pictures of the system, the procedures and the decisions show what can happen. The picture of a run shows what did happen.

## The system

Who is in the system, who asks whom for what, and what each unit keeps.

```mermaid
flowchart LR
  n1(["Host"])
  subgraph n2["Coffee shop"]
    n3["Customer"]
    n4["Cashier"]
    n5["Payment terminal"]
    n6["Register"]
    n7["Receipt printer"]
    n8["Ticket printer"]
    n9["Barista"]
    n10["Server"]
    n11["Counter"]
    n12[("receipts")]
    n13[("prices (must be given)")]
    n14[("orders")]
    n15[("drinks")]
  end
  n3 --- n12
  n6 --- n13
  n6 --- n14
  n11 --- n15
  n1 ==>|"Order drink"| n3
  n1 ==>|"List drinks"| n11
  n3 -->|"Take order"| n4
  n3 -->|"Hand over drink"| n10
  n4 -->|"Price order"| n6
  n4 -->|"Take payment"| n5
  n4 -->|"Record order"| n6
  n6 -.->|"Print ticket"| n8
  n6 -->|"Print receipt"| n7
  n8 -.->|"Prepare drink"| n9
  n9 -.->|"Stage drink"| n10
  n10 -->|"Put drink"| n11
  n10 -.->|"Announce order"| n3
  n10 -->|"Take drink"| n11
  classDef given fill:#fff6d6,stroke:#b7791f,color:#1c1c1c
  class n13 given
  classDef outside fill:#eef2f7,stroke:#64748b,color:#1c1c1c,stroke-dasharray:4 3
  class n1 outside
```

A thick arrow is asked by the host, the place where the system runs. A solid arrow asks and waits for the answer. A dotted arrow tells and does not wait. A cylinder is kept from one run to the next, and a yellow one must be given before the first run. A red box is a procedure that nobody executes, or a thing the check has a finding at.

## Procedures

A diamond is a decision: a step with more than one way out. A dotted arrow is the way a step takes when it fails, or when no answer comes in time. A step that fails and names no such way ends the procedure with an error.

### Order drink

`coffee.order-drink`, executed by Customer. Orders a drink, pays for it and keeps the receipt. [Line 18](sops.yaml#L18).

```mermaid
flowchart TB
  n1[["start: Take order (Cashier)"]]
  n2{"got"}
  n3["keep"]
  n4(("end"))
  n1 --> n2
  n2 -->|"keep"| n3
  n2 -->|"end"| n4
  n3 --> n4
```

### Announce order

`coffee.announce-order`, executed by Customer. Tells the customer that the order can be collected. [Line 48](sops.yaml#L48).

```mermaid
flowchart TB
  n1["start"]
  n2{"held"}
  n3[["collect: Hand over drink (Server)"]]
  n4(("end"))
  n1 --> n2
  n2 -->|"collect"| n3
  n2 -->|"end"| n4
  n3 --> n4
```

### Take order

`coffee.take-order`, executed by Cashier. Takes what the customer wants and the payment for it, and returns a receipt. [Line 98](sops.yaml#L98).

```mermaid
flowchart TB
  n1[["start: Price order (Register)"]]
  n2[["pay: Take payment (Payment terminal)"]]
  n3{"paid"}
  n4[["record: Record order (Register)"]]
  n5(("end"))
  n1 --> n2
  n2 --> n3
  n3 -->|"record"| n4
  n3 -->|"end"| n5
  n4 --> n5
```

### Take payment

`coffee.take-payment`, executed by Payment terminal. Collects the price of one order and says whether it was paid or refused. [Line 148](sops.yaml#L148).

```mermaid
flowchart TB
  n1["start"]
  n2(("end"))
  n1 --> n2
```

### Price order

`coffee.price-order`, executed by Register. Gives the price of an order. [Line 174](sops.yaml#L174).

```mermaid
flowchart TB
  n1["start"]
  n2(("end"))
  n1 --> n2
```

### Record order

`coffee.record-order`, executed by Register. Stores a paid order, gives it a number and returns its receipt. [Line 192](sops.yaml#L192).

```mermaid
flowchart TB
  n1["start"]
  n2>"ticket: Print ticket (Ticket printer), no wait"]
  n3[["print: Print receipt (Receipt printer)"]]
  n4(("end"))
  n1 --> n2
  n2 --> n3
  n3 --> n4
```

### Print receipt

`coffee.print-receipt`, executed by Receipt printer. Prints the receipt of one order, with its number. [Line 240](sops.yaml#L240).

```mermaid
flowchart TB
  n1["start"]
  n2(("end"))
  n1 --> n2
```

### Print ticket

`coffee.print-ticket`, executed by Ticket printer. Prints the ticket of one order, with its number and the drink to make. [Line 265](sops.yaml#L265).

```mermaid
flowchart TB
  n1["start"]
  n2>"tell: Prepare drink (Barista), no wait"]
  n3(("end"))
  n1 --> n2
  n2 --> n3
```

### Prepare drink

`coffee.prepare-drink`, executed by Barista. Makes the drink on a ticket. [Line 298](sops.yaml#L298).

```mermaid
flowchart TB
  n1["start"]
  n2>"hand: Stage drink (Server), no wait"]
  n3(("end"))
  n1 --> n2
  n2 --> n3
```

### Stage drink

`coffee.stage-drink`, executed by Server. Takes a finished drink with its ticket and keeps it for collection. [Line 332](sops.yaml#L332).

```mermaid
flowchart TB
  n1[["start: Put drink (Counter)"]]
  n2>"call: Announce order (Customer), no wait"]
  n3(("end"))
  n1 --> n2
  n2 --> n3
```

### Hand over drink

`coffee.hand-over-drink`, executed by Server. Gives the drink of an order to the holder of its receipt. [Line 351](sops.yaml#L351).

```mermaid
flowchart TB
  n1[["start: Take drink (Counter)"]]
  n2(("end"))
  n1 --> n2
```

### Put drink

`coffee.put-drink`, executed by Counter. Receives a finished drink and keeps it. [Line 386](sops.yaml#L386).

```mermaid
flowchart TB
  n1["start"]
  n2(("end"))
  n1 --> n2
```

### Take drink

`coffee.take-drink`, executed by Counter. Gives back the drink with a given number and no longer keeps it. [Line 403](sops.yaml#L403).

```mermaid
flowchart TB
  n1["start"]
  n2(("end"))
  n1 --> n2
```

### List drinks

`coffee.list-drinks`, executed by Counter. Says which drinks are waiting. [Line 422](sops.yaml#L422).

```mermaid
flowchart TB
  n1["start"]
  n2(("end"))
  n1 --> n2
```

## Decisions

What each decision is taken on, where each of those comes from, and where the decision can lead.

### Decides whether there is a receipt to keep.

`coffee.order-drink.got`, taken by Customer. [Line 30](sops.yaml#L30).

Rule: Returns `keep` when there is a receipt, and `end` when there is none.

```mermaid
flowchart LR
  n1{"Decides whether there is a receipt to keep. (Customer)"}
  n2[/"receipt at /data/receipt"/]
  n3[["start: Take order (Cashier)"]]
  n4("keep")
  n5("end")
  n2 --> n1
  n3 --> n2
  n1 ==> n4
  n1 ==> n5
```

### Decides whether the customer goes to the counter.

`coffee.announce-order.held`, taken by Customer. [Line 66](sops.yaml#L66).

Rule: Returns `collect` when there is a receipt, and `end` when there is none.

```mermaid
flowchart LR
  n1{"Decides whether the customer goes to the counter. (Customer)"}
  n2[/"receipt at /data/receipt"/]
  n3[["start"]]
  n4("collect")
  n5("end")
  n2 --> n1
  n3 --> n2
  n1 ==> n4
  n1 ==> n5
```

### Decides whether the order goes on.

`coffee.take-order.paid`, taken by Cashier. [Line 116](sops.yaml#L116).

Rule: Returns `record` when the payment is paid, and `end` when it is refused.

```mermaid
flowchart LR
  n1{"Decides whether the order goes on. (Cashier)"}
  n2[/"payment at /data/payment"/]
  n3[["pay: Take payment (Payment terminal)"]]
  n4("record")
  n5("end")
  n2 --> n1
  n3 --> n2
  n1 ==> n4
  n1 ==> n5
```

## One run

Read from the log of a run. An open arrowhead tells and does not wait.

### A latte is ordered, paid, made and collected

```mermaid
sequenceDiagram
  actor n1 as Host
  participant n2 as Customer
  participant n3 as Cashier
  participant n4 as Register
  participant n5 as Payment terminal
  participant n6 as Receipt printer
  participant n7 as Ticket printer
  participant n8 as Barista
  participant n9 as Server
  participant n10 as Counter
  n1->>n2: Order drink
  n2->>n3: Take order
  n3->>n4: Price order
  n3->>n5: Take payment
  Note over n3: decided paid: record
  n3->>n4: Record order
  n4->>n6: Print receipt
  Note over n2: decided got: keep
  n4-)n7: Print ticket
  n7-)n8: Prepare drink
  n8-)n9: Stage drink
  n9->>n10: Put drink
  n9-)n2: Announce order
  Note over n2: decided held: collect
  n2->>n9: Hand over drink
  n9->>n10: Take drink
```

## Other formats

| File | Holds |
| --- | --- |
| [`coffee.order-drink.bpmn`](coffee.order-drink.bpmn) | Order drink as BPMN 2.0, for a process modelling tool. |
| [`coffee.list-drinks.bpmn`](coffee.list-drinks.bpmn) | List drinks as BPMN 2.0, for a process modelling tool. |
