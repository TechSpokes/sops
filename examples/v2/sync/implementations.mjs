// Stand-ins for the operations of the sync example: one function for each
// step that has an operation, under the address of the step.
//
// `world` plays what is outside the document: the two systems, the clock
// and the mail. A test sets it and reads it back.

export const createWorld = () => ({
  now: '2030-01-02T02:00:00Z', // the time it is
  changed: [],                 // the customers of the sales system, each with the time it changed
  size: 2,                     // how many customers a page holds
  billing: new Map(),          // the customers of the billing system, by id
  saving: 0,                   // how many customers are being saved now
  most: 0,                     // the most that were being saved at the same moment
  reports: []
})

export const implementations = world => ({
  'org.example.sync-customers.start': (data, kept) => ({
    ...(kept['last-sync'] ? { since: kept['last-sync'] } : {}),
    started: world.now
  }),
  'org.example.list-changed-customers.start': ({ since, page }) => {
    const all = world.changed.filter(customer => !since || customer.changed > since)
    const from = page ? Number(page) : 0
    const customers = all.slice(from, from + world.size).map(({ changed, ...customer }) => customer)
    return { customers, next: from + world.size < all.length ? String(from + world.size) : null }
  },
  'org.example.save-customer.start': async ({ customer }) => {
    world.most = Math.max(world.most, ++world.saving)
    await new Promise(resolve => setTimeout(resolve, 1))
    world.saving--
    if (!customer.email) throw new Error('a customer needs an email')
    const result = world.billing.has(customer.id) ? 'updated' : 'created'
    world.billing.set(customer.id, customer)
    return { result }
  },
  'org.example.save-customer.refused': () => ({ result: 'refused' }),
  'org.example.sync-customers.count': ({ results, totals = { created: 0, updated: 0, refused: 0 } }) => {
    const sum = { ...totals }
    for (const result of results) sum[result]++
    return { totals: sum }
  },
  'org.example.sync-customers.more': ({ next }) => next === null ? 'mark' : 'fetch',
  'org.example.sync-customers.mark': ({ started }) => ({ returns: {}, stores: { 'last-sync': started } }),
  'org.example.send-report.start': report => { world.reports.push(report) }
})
