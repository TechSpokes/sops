// Stand-ins for the operations of the coffee shop: one function for each step
// that has an operation, under the address of the step.
//
// A function receives the data its step passes and what its operation
// retrieves. It returns the data the step expects. An operation that stores
// answers with `returns` and `stores`.

export const implementations = {
  'coffee.order-drink.got': ({ receipt }) => receipt ? 'keep' : 'end',
  'coffee.order-drink.keep': ({ receipt }, { receipts = [] }) => ({
    returns: {},
    stores: { receipts: [...receipts, receipt] }
  }),
  'coffee.announce-order.start': ({ number }, { receipts = [] }) => {
    const receipt = receipts.find(held => held.number === number)
    return {
      returns: receipt ? { receipt } : {},
      stores: { receipts: receipts.filter(held => held.number !== number) }
    }
  },
  'coffee.announce-order.held': ({ receipt }) => receipt ? 'collect' : 'end',
  'coffee.take-order.paid': ({ payment }) => payment === 'paid' ? 'record' : 'end',
  'coffee.take-payment.start': ({ card }) => ({ outcome: card === 'valid' ? 'paid' : 'refused' }),
  'coffee.price-order.start': ({ order }, { prices }) => ({ price: prices[order.drink][order.size] }),
  'coffee.record-order.start': ({ order, price }, { orders = [] }) => {
    const number = Math.max(0, ...orders.map(recorded => recorded.number)) + 1
    return { returns: { number }, stores: { orders: [...orders, { number, order, price }] } }
  },
  'coffee.print-receipt.start': ({ number, order, price }) => ({ receipt: { number, ...order, price } }),
  'coffee.print-ticket.start': ({ number, order }) => ({ ticket: { number, ...order } }),
  'coffee.prepare-drink.start': ({ ticket }) => ({ drink: { ...ticket } }),
  'coffee.put-drink.start': ({ drink }, { drinks = [] }) => ({
    returns: {},
    stores: { drinks: [...drinks, drink] }
  }),
  'coffee.take-drink.start': ({ number }, { drinks = [] }) => {
    const drink = drinks.find(waiting => waiting.number === number)
    return {
      returns: drink ? { drink } : {},
      stores: { drinks: drinks.filter(waiting => waiting.number !== number) }
    }
  },
  'coffee.list-drinks.start': (data, { drinks = [] }) => ({ drinks })
}

// What no operation stores is given by whoever runs the shop.
export const given = () => ({
  'coffee.shop.register': {
    prices: {
      latte: { small: 300, medium: 350, large: 400 },
      tea: { small: 200, medium: 250, large: 300 }
    }
  }
})
