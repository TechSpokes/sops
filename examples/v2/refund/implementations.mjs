// Stand-ins for the operations of the refund example: one function for each
// step that has an operation, under the address of the step.
//
// `world` plays what is outside the document: the team lead who answers, the
// payment service and the mail. A test sets it and reads it back.

export const createWorld = () => ({
  lead: () => ({ approved: true, note: 'Approved.' }), // what the team lead answers
  service: 'answers',                                   // 'answers', 'pays and gives no answer' or 'gives no answer'
  refunds: [],                                          // what the payment service paid
  messages: []                                          // what the mailer sent
})

const never = new Promise(() => {})

export const implementations = world => ({
  'org.example.find-order.start': ({ number }, { orders = {} }) => {
    if (!orders[number]) throw new Error(`there is no order ${number}`)
    return { order: orders[number] }
  },
  'org.example.propose-decision.start': ({ request, order }) => ({
    proposal: /broken|never arrived/.test(request.reason)
      ? { decision: 'refund', amount: order.total, reason: 'The customer did not get what was paid for.' }
      : { decision: 'refuse', reason: 'The reason given is not one the company refunds.' }
  }),
  'org.example.handle-refund.sort': ({ proposal }, { limit }) =>
    proposal.decision === 'refuse' ? 'refuse' : proposal.amount <= limit ? 'pay' : 'approve',
  'org.example.approve-refund.start': async data => {
    const approval = await world.lead(data)
    return approval ? { approval } : never
  },
  'org.example.handle-refund.approved': ({ approval }) => approval.approved ? 'pay' : 'declined',
  'org.example.handle-refund.unanswered': () => ({ reason: 'Nobody could approve the refund in time. Please write to us again.' }),
  'org.example.pay-refund.start': ({ order, amount }) => {
    if (world.service === 'gives no answer') return never
    const payment = { refund: `refund-${order.number}-${world.refunds.length + 1}` }
    world.refunds.push({ ...payment, order: order.number, amount })
    return world.service === 'pays and gives no answer' ? never : { payment }
  },
  'org.example.find-refund.start': ({ order }) => {
    const paid = world.refunds.find(refund => refund.order === order.number)
    world.service = 'answers' // the service is back when it is asked again
    return paid ? { payment: { refund: paid.refund } } : {}
  },
  'org.example.handle-refund.found': ({ payment }) => payment ? 'tell' : 'again',
  'org.example.send-message.start': message => { world.messages.push(message) }
})

// What no operation stores is given by whoever runs the system: the limit
// above which a person approves, and the orders of the company.
export const given = () => ({
  'org.example.support.desk': { limit: 5000 },
  'org.example.support.orders': {
    orders: {
      'A-1': { number: 'A-1', customer: 'ada@example.org', total: 2400 },
      'A-2': { number: 'A-2', customer: 'bo@example.org', total: 18000 }
    }
  }
})
