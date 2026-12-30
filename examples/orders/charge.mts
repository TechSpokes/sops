// A synthetic provider for the `charge` operation. See docs/types.md.
import type { OrdersPayments1ChargeHandler } from './catalog.d.ts'

// A real provider keeps this in its database.
const receipts = new Map<string, string>()

export const charge: OrdersPayments1ChargeHandler = (input, { businessKey }) => {
  if (input.amount > 500_000) return { error: { code: 'declined', value: { reason: 'over the limit' } } }
  const receipt = receipts.get(businessKey) ?? 'R' + (receipts.size + 1)
  receipts.set(businessKey, receipt)
  return { ok: { receipt } }
}
