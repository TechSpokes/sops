import { createHash } from 'node:crypto'

const escape = s => s.replaceAll('~', '~0').replaceAll('/', '~1')
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value)

// Input is already acquired by the host. Discovery never performs I/O.
export function inspect(bytes, { source, format, path, method, name, required = [] }) {
  if (!Array.isArray(required) || required.length) throw Error('UNSUPPORTED_EXTENSION')
  if (!(bytes instanceof Uint8Array) || typeof source !== 'string' || !source) throw Error('INVALID_SOURCE')
  const document = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes))
  const origin = { source, format, integrity: 'sha256-' + createHash('sha256').update(bytes).digest('hex'),
    transform: 'discovery/0.1.0' }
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
