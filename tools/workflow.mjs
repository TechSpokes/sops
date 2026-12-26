import Ajv from 'ajv/dist/2020.js'
import { readFileSync } from 'node:fs'
import { parse } from 'yaml'
import { analyze } from './bindings.mjs'

const schema = name => JSON.parse(readFileSync(new URL('../schemas/' + name + '/1.0.0.schema.json', import.meta.url)))
const ajv = new Ajv({ ownProperties: true })
ajv.addSchema(schema('composition')).addSchema(schema('binding'))
const valid = ajv.compile(schema('workflow'))

// Draft structural and graph checks only. Catalog and payload resolution are separate.
export function readWorkflow(source) {
  const doc = parse(source, { uniqueKeys: true, maxAliasCount: 0 })
  if (!valid(doc)) throw Error('INVALID_WORKFLOW ' + ajv.errorsText(valid.errors))
  const steps = Object.create(null)
  for (const [name, step] of Object.entries(doc.steps)) {
    if (Object.hasOwn(step, 'call')) {
      if (!Object.hasOwn(doc.requires, step.call)) throw Error('UNKNOWN_SLOT /steps/' + name + '/call')
      steps[name] = { binding: step.input, exits: [
        { target: step.success, produces: true },
        { target: step.error, produces: false }
      ] }
    } else {
      if (step.fail && !Object.hasOwn(doc.provides.errors, step.fail)) throw Error('UNKNOWN_ERROR /steps/' + name + '/fail')
      steps[name] = { terminal: true, exits: [], binding: step.return ?? step.payload }
    }
  }
  analyze({ start: doc.start, steps })
  return doc
}
