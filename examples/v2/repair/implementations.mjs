// Stand-ins for the operations of the bicycle workshop: one function for each
// step that has an operation, under the address of the step.
//
// `world` plays what is outside the document: the price the mechanic says,
// and the customer, who answers and is told. A test sets it and reads it back.

export const createWorld = () => ({
  price: 4000,          // what the mechanic says the repair costs
  customer: () => true, // what the customer answers, or null for no answer
  messages: []          // what the customer was told
})

export const implementations = world => ({
  'org.example.estimate-repair.start': () => ({ price: world.price }),
  'org.example.repair-bicycle.sort': ({ price }, { limit }) => price <= limit ? 'repair' : 'ask',
  'org.example.repair-bicycle.answered': ({ accepted }) => accepted ? 'repair' : 'tell',
  'org.example.do-repair.start': () => ({ repaired: true })
})

// The customer is outside the document: whoever runs the system answers.
export const outside = world => ({
  'org.example.accept-price': data => {
    const accepted = world.customer(data)
    return accepted === null ? new Promise(() => {}) : { accepted }
  },
  'org.example.tell-customer': message => { world.messages.push(message) }
})

// No operation stores the limit: the owner of the workshop gives it.
export const given = () => ({ 'org.example.workshop.desk': { limit: 5000 } })
