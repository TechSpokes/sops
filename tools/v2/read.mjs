// Reads a document of version 2.0.0 and indexes what is written in it.
// No network access, clock or random source.
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { parse } from 'yaml'

export const list = value => Array.isArray(value) ? value : []
export const written = value => value !== null && typeof value === 'object' && !Array.isArray(value)

// The id of the procedure that an item names. The item is an id, an
// interaction, a wire or a procedure written out.
export const procedureOf = item => typeof item === 'string' ? item : item?.procedure ?? item?.id
export const unitOf = item => typeof item === 'string' ? item : item?.id
export const callsOf = step => typeof step?.calls === 'string' ? [step.calls] : list(step?.calls)

export const executes = (unit, procedure) => list(unit?.procedures).some(item => procedureOf(item) === procedure)
export const declares = (unit, relation, procedure) => list(unit?.[relation]).some(item => procedureOf(item) === procedure)
export const encloses = (unit, id) => list(unit?.units).some(item => unitOf(item) === id)
export const wireFor = (unit, procedure) => list(unit?.wiring).find(wire => wire?.procedure === procedure)

export function readSystem(file) {
  const path = resolve(file)
  return indexSystem(parse(readFileSync(path, 'utf8')), path)
}

export function indexSystem(root, file = '') {
  const system = {
    root,
    file,
    units: new Map(),      // id of a unit -> the unit
    parent: new Map(),     // id of a unit -> id of its environment, null for the root
    procedures: new Map(), // id of a procedure -> the procedure, written out
    executors: new Map()   // id of a procedure -> ids of the units that execute it
  }
  const visit = (unit, environment) => {
    if (!written(unit) || typeof unit.id !== 'string' || system.units.has(unit.id)) return
    system.units.set(unit.id, unit)
    system.parent.set(unit.id, environment)
    for (const item of list(unit.procedures)) {
      const id = procedureOf(item)
      if (typeof id !== 'string') continue
      if (written(item) && !system.procedures.has(id)) system.procedures.set(id, item)
      if (!system.executors.has(id)) system.executors.set(id, [])
      if (!system.executors.get(id).includes(unit.id)) system.executors.get(id).push(unit.id)
    }
    for (const enclosed of list(unit.units)) visit(enclosed, unit.id)
  }
  visit(root, null)
  return system
}

// Every step of every procedure written out, with its address.
export function stepsOf(system) {
  const steps = []
  for (const [id, procedure] of system.procedures) {
    for (const [key, step] of Object.entries(written(procedure.steps) ? procedure.steps : {})) {
      if (written(step)) steps.push({ procedure, id, key, step, address: `${id}.${key}` })
    }
  }
  return steps
}

// A unit has a way to a procedure inside itself: a wire to a unit it
// encloses, or the procedure in its own procedures.
export function insideWay(unit, procedure) {
  const wire = wireFor(unit, procedure)
  if (wire && wire.unit !== unit.id) return encloses(unit, wire.unit)
  return executes(unit, procedure)
}

// Who executes a procedure. A unit is asked from inside, by one of its own
// steps or by a unit it encloses, or from outside. The answer is { unit },
// { outside: relation } when the root asks its outside, or { failed } with
// the unit that has no way to the procedure.
export function ask(system, unitId, relation, procedure, inside) {
  const unit = system.units.get(unitId)
  const wire = wireFor(unit, procedure)
  if (wire && wire.unit !== unitId) {
    return encloses(unit, wire.unit) && system.units.has(wire.unit)
      ? ask(system, wire.unit, relation, procedure, false)
      : { failed: unitId }
  }
  if (executes(unit, procedure)) return { unit: unitId }
  if (inside && declares(unit, relation, procedure)) {
    const environment = system.parent.get(unitId)
    return environment ? ask(system, environment, relation, procedure, true) : { outside: relation }
  }
  return { failed: unitId }
}
