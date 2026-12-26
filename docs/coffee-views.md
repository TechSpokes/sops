# Coffee shop

Possible paths in the definition. Individual execution traces are separate.

The draft passes the entire order context to each call. Both ticket requests are shown. The payment error edge represents the draft’s _on_failure spelling.

## Control flow

```mermaid
flowchart TB
  s_baristaStepBrew["Barista : print ticket"]
  s_baristaStepFinish["Barista : Return"]
  s_baristaStepReadyForDelivery["Barista : deliver beverage"]
  s_cashierStepCallBarista["Cashier : prepare beverage"]
  s_cashierStepComplete["Cashier : Complete"]
  s_cashierStepPaymentFailed["Cashier : Payment failed"]
  s_cashierStepProcessOrder["Cashier : validate payment"]
  s_cashierStepRecordOrder["Cashier : record order"]
  s_registerStepProcessRecord["Register : print receipt"]
  s_registerStepSendBaristaTicket["Register : print ticket"]
  s_registerStepTerminate["Register : Return"]
  s_baristaStepBrew -->|"success"| s_baristaStepReadyForDelivery
  s_baristaStepFinish -->|"return"| s_cashierStepComplete
  s_baristaStepReadyForDelivery -->|"success"| s_baristaStepFinish
  s_cashierStepCallBarista -->|"call"| s_baristaStepBrew
  s_cashierStepProcessOrder -->|"error"| s_cashierStepPaymentFailed
  s_cashierStepProcessOrder -->|"success"| s_cashierStepRecordOrder
  s_cashierStepRecordOrder -->|"call"| s_registerStepProcessRecord
  s_registerStepProcessRecord -->|"success"| s_registerStepSendBaristaTicket
  s_registerStepSendBaristaTicket -->|"success"| s_registerStepTerminate
  s_registerStepTerminate -->|"return"| s_cashierStepCallBarista
```

## Data lineage

```mermaid
flowchart LR
  input["Workflow input"]
  s_baristaStepBrew["Barista : print ticket"]
  s_baristaStepReadyForDelivery["Barista : deliver beverage"]
  s_cashierStepCallBarista["Cashier : prepare beverage"]
  s_cashierStepProcessOrder["Cashier : validate payment"]
  s_cashierStepRecordOrder["Cashier : record order"]
  s_registerStepProcessRecord["Register : print receipt"]
  s_registerStepSendBaristaTicket["Register : print ticket"]
  input -->|"input"| s_baristaStepBrew
  input -->|"input"| s_baristaStepReadyForDelivery
  input -->|"input"| s_cashierStepCallBarista
  input -->|"input"| s_cashierStepProcessOrder
  input -->|"input"| s_cashierStepRecordOrder
  input -->|"input"| s_registerStepProcessRecord
  input -->|"input"| s_registerStepSendBaristaTicket
```

## Required ports

```mermaid
flowchart LR
  p_barista["Port : barista"]
  p_baristaPrinter["Port : baristaPrinter"]
  p_paymentProcessor["Port : paymentProcessor"]
  p_register["Port : register"]
  p_registerPrinter["Port : registerPrinter"]
  p_server["Port : server"]
  s_baristaStepBrew["Barista : print ticket"]
  s_baristaStepReadyForDelivery["Barista : deliver beverage"]
  s_cashierStepCallBarista["Cashier : prepare beverage"]
  s_cashierStepProcessOrder["Cashier : validate payment"]
  s_cashierStepRecordOrder["Cashier : record order"]
  s_registerStepProcessRecord["Register : print receipt"]
  s_registerStepSendBaristaTicket["Register : print ticket"]
  s_baristaStepBrew -->|"requires"| p_baristaPrinter
  s_baristaStepReadyForDelivery -->|"requires"| p_server
  s_cashierStepCallBarista -->|"requires"| p_barista
  s_cashierStepProcessOrder -->|"requires"| p_paymentProcessor
  s_cashierStepRecordOrder -->|"requires"| p_register
  s_registerStepProcessRecord -->|"requires"| p_registerPrinter
  s_registerStepSendBaristaTicket -->|"requires"| p_baristaPrinter
```

## Step definitions

| Step | Owner | Source |
| --- | --- | --- |
| print ticket | Barista | [s_baristaStepBrew](../examples/coffee-shop.sops#L156) |
| Return | Barista | [s_baristaStepFinish](../examples/coffee-shop.sops#L164) |
| deliver beverage | Barista | [s_baristaStepReadyForDelivery](../examples/coffee-shop.sops#L160) |
| prepare beverage | Cashier | [s_cashierStepCallBarista](../examples/coffee-shop.sops#L77) |
| Complete | Cashier | [s_cashierStepComplete](../examples/coffee-shop.sops#L85) |
| Payment failed | Cashier | [s_cashierStepPaymentFailed](../examples/coffee-shop.sops#L81) |
| validate payment | Cashier | [s_cashierStepProcessOrder](../examples/coffee-shop.sops#L68) |
| record order | Cashier | [s_cashierStepRecordOrder](../examples/coffee-shop.sops#L73) |
| print receipt | Register | [s_registerStepProcessRecord](../examples/coffee-shop.sops#L114) |
| print ticket | Register | [s_registerStepSendBaristaTicket](../examples/coffee-shop.sops#L118) |
| Return | Register | [s_registerStepTerminate](../examples/coffee-shop.sops#L122) |
