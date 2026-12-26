import { createHash } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { readBinding } from './bindings.mjs'

const escape = s => s.replaceAll('~', '~0').replaceAll('/', '~1')
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value)

// Input is already acquired by the host. Discovery never performs I/O.
export function inspect(bytes, { source, format, path, method, name, pointer, required = [] }) {
  if (!Array.isArray(required) || required.length) throw Error('UNSUPPORTED_EXTENSION')
  if (!(bytes instanceof Uint8Array) || typeof source !== 'string' || !source) throw Error('INVALID_SOURCE')
  let document
  try { document = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)) }
  catch { throw Error('INVALID_DOCUMENT') }
  if (!object(document)) throw Error('INVALID_DOCUMENT')
  // The profile reserves this marker at every depth, including unselected operations.
  const pending = [document]
  while (pending.length) {
    const node = pending.pop()
    if (Object.hasOwn(node, 'x-sops-required') &&
        (!Array.isArray(node['x-sops-required']) || node['x-sops-required'].length)) {
      throw Error('UNSUPPORTED_EXTENSION')
    }
    for (const child of Object.values(node)) if (child && typeof child === 'object') pending.push(child)
  }
  const origin = { source, format, integrity: 'sha256-' + createHash('sha256').update(bytes).digest('hex'),
    transform: 'discovery/0.2.0' }
  if (format === 'jsonschema') {
    if (document.$schema !== 'https://json-schema.org/draft/2020-12/schema') throw Error('UNSUPPORTED_VERSION')
    if (Object.hasOwn(document, '$vocabulary') &&
        (!object(document.$vocabulary) || Object.values(document.$vocabulary).some(v => v !== false))) {
      throw Error('UNSUPPORTED_EXTENSION')
    }
    return { origin: { ...origin, version: '2020-12', dialect: document.$schema, pointer: '' },
      fidelity: 'exact', schema: document, unresolved: ['validation', 'resourceLock'] }
  }
  if (format === 'cloudevents') {
    if (document.specversion !== '1.0') throw Error('UNSUPPORTED_VERSION')
    const identity = [document.source, document.id]
    if (![...identity, document.type].every(v => typeof v === 'string' && v)) throw Error('INVALID_EVENT')
    return { origin: { ...origin, version: '1.0', pointer: '', dialect: document.dataschema ?? null },
      fidelity: 'exact', identity, type: document.type, unresolved: ['producerTrust'] }
  }
  if (format === 'asyncapi') {
    if (document.asyncapi !== '3.1.0') throw Error('UNSUPPORTED_VERSION')
    const location = readBinding({ from: pointer }, document)
    if (typeof location !== 'string') throw Error('INVALID_SELECTION')
    const match = /^\$message\.(header|payload)#(\/.*)$/.exec(location)
    const supported = match && !/~(?![01])|[%#]/.test(match[2])
    return { origin: { ...origin, version: document.asyncapi, pointer, dialect: 'asyncapi-runtime-expression' },
      fidelity: supported ? 'mapped' : 'adapterRequired', location,
      correlation: supported ? { section: match[1], from: match[2] } : null,
      unresolved: supported ? ['transport'] : ['transport', 'correlation'] }
  }
  if (format === 'arazzo' || format === 'openworkflow') {
    const ar = format === 'arazzo'
    const version = ar ? document.arazzo : document.document?.dsl
    if (version !== (ar ? '1.1.0' : '1.0.3')) throw Error('UNSUPPORTED_VERSION')
    const expression = readBinding({ from: pointer }, document)
    if (typeof expression !== 'string') throw Error('INVALID_SELECTION')
    // A selected expression only. Never infer or execute an arbitrary foreign language.
    const input = ar && /^\$inputs\.([A-Za-z_][A-Za-z0-9_]*)$/.exec(expression)
    const dialect = ar ? 'arazzo-runtime-expression' : document.evaluate?.language ?? 'jq'
    return { origin: { ...origin, version, pointer, dialect }, expression,
      fidelity: input ? 'mapped' : ar ? 'unsupported' : 'adapterRequired',
      binding: input ? { from: '/input/' + input[1] } : null,
      unresolved: input ? ['inputPresence'] : ['expression'] }
  }
  if (format === 'openapi') {
    if (document.openapi !== '3.1.1') throw Error('UNSUPPORTED_VERSION')
    if (typeof path !== 'string' || !path.startsWith('/') ||
        !['get','post','put','patch','delete','head','options','trace'].includes(method)) throw Error('INVALID_SELECTION')
    const op = document.paths?.[path]?.[method]
    if (!object(op?.responses)) throw Error('MISSING_RESPONSES')
    const alternatives = []
    const unresolved = []
    for (const [status, response] of Object.entries(op.responses)) {
      if (status === 'default' || status === '2XX') unresolved.push('range:' + status)
      if (!/^2[0-9]{2}$/.test(status)) continue
      if (!object(response)) throw Error('INVALID_RESPONSE')
      if (Object.hasOwn(response, '$ref')) unresolved.push('reference:' + status)
      if (response.content !== undefined && !object(response.content)) throw Error('INVALID_CONTENT')
      alternatives.push({ status, media: Object.keys(response.content ?? {}).sort(), response })
    }
    const partial = !alternatives.length || unresolved.length > 0
    unresolved.push('transport', 'authorization', 'effects')
    return { origin: { ...origin, version: document.openapi,
      dialect: document.jsonSchemaDialect ?? 'https://spec.openapis.org/oas/3.1/dialect/base',
      pointer: '/paths/' + escape(path) + '/' + method },
      fidelity: partial ? 'adapterRequired' : 'mapped', alternatives, unresolved }
  }
  if (format === 'mcp') {
    // The host supplies the negotiated version alongside the tools/list result.
    if (document.protocolVersion !== '2025-11-25') throw Error('UNSUPPORTED_VERSION')
    if (typeof name !== 'string' || !name || !Array.isArray(document.tools)) throw Error('INVALID_SELECTION')
    if (!document.tools.every(object)) throw Error('INVALID_TOOL_SCHEMA')
    const matches = document.tools.filter(tool => tool.name === name)
    if (matches.length !== 1) throw Error('AMBIGUOUS_OR_MISSING_TOOL')
    const tool = matches[0]
    if (!object(tool.inputSchema) || (Object.hasOwn(tool, 'outputSchema') && !object(tool.outputSchema))) {
      throw Error('INVALID_TOOL_SCHEMA')
    }
    const unresolved = ['authorization','effects']
    if (!tool.outputSchema) unresolved.push('outputSchema')
    return { origin: { ...origin, version: document.protocolVersion,
      pointer: '/tools/' + document.tools.indexOf(tool),
      dialect: { input: tool.inputSchema.$schema ?? null, output: tool.outputSchema?.$schema ?? null } },
      fidelity: tool.outputSchema ? 'mapped' : 'adapterRequired', tool, unresolved }
  }
  throw Error('UNSUPPORTED_FORMAT')
}

// Keep the source separately. Reprojection alone cannot recover lost fields.
export function archive(bytes, selection) {
  return { encoded: Buffer.from(bytes).toString('base64'), report: inspect(bytes, selection) }
}

export function restore(record, selection, trustedOrigin) {
  const bytes = Buffer.from(record.encoded, 'base64')
  if (bytes.toString('base64') !== record.encoded) throw Error('INVALID_ENCODING')
  const report = inspect(bytes, selection)
  if (!isDeepStrictEqual(report.origin, trustedOrigin)) throw Error('ORIGIN_DRIFT')
  if (!isDeepStrictEqual(report, record.report)) throw Error('PROJECTION_DRIFT')
  return bytes
}
