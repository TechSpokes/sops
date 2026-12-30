// Stand-ins for the operations of the onboarding example: one function for
// each step that has an operation, under the address of the step.
//
// `world` plays what is outside the document: the technician, the calendar
// and the mail. A test sets it and reads it back.

export const createWorld = () => ({
  technician: employee => `SN-${employee.name.length}`, // sets a laptop up and gives its serial number, or never answers
  today: '2030-01-01',                                  // the day it is
  dawn: null,                                           // a promise for the first day, when the test wants to wait for it
  doing: [],                                            // the work in progress, to see what happens at the same time
  messages: []
})

const never = new Promise(() => {})
const lastDayOfMonth = day => {
  const [year, month] = day.split('-').map(Number)
  const days = [31, year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]
  return `${day.slice(0, 8)}${days[month - 1]}`
}

export const implementations = world => ({
  'org.example.create-account.start': ({ employee }, { accounts = {} }) => {
    world.doing.push('account')
    const base = employee.name.toLowerCase().replace(/[^a-z]+/g, '.')
    let account = base
    for (let number = 2; account in accounts; number++) account = `${base}${number}`
    return { returns: { account }, stores: { accounts: { ...accounts, [account]: employee.name } } }
  },
  'org.example.prepare-laptop.start': async ({ employee }) => {
    world.doing.push('laptop')
    const laptop = await world.technician(employee)
    return laptop ? { laptop } : never
  },
  'org.example.enroll-in-payroll.start': ({ employee }, { payroll = [] }) => {
    world.doing.push('payroll')
    const entry = { name: employee.name, 'first-pay': lastDayOfMonth(employee['first-day']) }
    return { returns: { payroll: { 'first-pay': entry['first-pay'] } }, stores: { payroll: [...payroll, entry] } }
  },
  'org.example.onboard-employee.wait': async ({ day }) => {
    if (day > world.today) await world.dawn
  },
  'org.example.send-welcome.start': message => { world.messages.push(message) }
})
