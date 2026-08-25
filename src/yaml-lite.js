import { isPlainObject } from './contracts.js'

export class YamlLiteError extends Error {
  constructor(message, line) {
    super(line === undefined ? message : `${message} at line ${line}`)
    this.name = 'YamlLiteError'
    this.line = line
  }
}

function scalar(text, line) {
  const value = text.trim()
  if (value === '') return undefined
  if (value === 'null' || value === '~') return null
  if (value === 'true') return true
  if (value === 'false') return false
  if (/^-?(?:0|[1-9]\d*)(?:\.\d+)?$/.test(value)) return Number(value)
  if (value.startsWith('"')) {
    try {
      return JSON.parse(value)
    } catch {
      throw new YamlLiteError('invalid double-quoted string', line)
    }
  }
  if (value.startsWith("'") && value.endsWith("'")) {
    return value.slice(1, -1).replaceAll("''", "'")
  }
  if (value.startsWith('[') || value.startsWith('{')) {
    try {
      return JSON.parse(value)
    } catch {
      throw new YamlLiteError('inline arrays and objects must use JSON syntax', line)
    }
  }
  return value
}

function splitPair(content, line) {
  const colon = content.indexOf(':')
  if (colon <= 0) throw new YamlLiteError('expected a key/value pair', line)
  const key = content.slice(0, colon).trim()
  if (!/^[A-Za-z_][A-Za-z0-9_.-]*$/.test(key)) {
    throw new YamlLiteError(`unsupported key ${JSON.stringify(key)}`, line)
  }
  return [key, content.slice(colon + 1).trim()]
}

function tokenize(text) {
  const tokens = []
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/)
  for (let index = 0; index < lines.length; index += 1) {
    const raw = lines[index]
    if (/^\s*\t/.test(raw)) throw new YamlLiteError('tabs are not allowed for indentation', index + 1)
    const content = raw.trim()
    if (content === '' || content.startsWith('#') || content === '---' || content === '...') continue
    const indent = raw.length - raw.trimStart().length
    tokens.push({ indent, content, line: index + 1 })
  }
  return tokens
}

function parseMap(tokens, start, indent) {
  const output = {}
  let index = start
  while (index < tokens.length) {
    const token = tokens[index]
    if (token.indent < indent) break
    if (token.indent > indent) throw new YamlLiteError('unexpected indentation', token.line)
    if (token.content.startsWith('-')) break
    const [key, rest] = splitPair(token.content, token.line)
    if (Object.hasOwn(output, key)) throw new YamlLiteError(`duplicate key ${JSON.stringify(key)}`, token.line)
    index += 1
    if (rest !== '') {
      output[key] = scalar(rest, token.line)
      continue
    }
    if (index >= tokens.length || tokens[index].indent <= indent) {
      output[key] = null
      continue
    }
    const [nested, next] = parseBlock(tokens, index, tokens[index].indent)
    output[key] = nested
    index = next
  }
  return [output, index]
}

function parseSequence(tokens, start, indent) {
  const output = []
  let index = start
  while (index < tokens.length) {
    const token = tokens[index]
    if (token.indent < indent) break
    if (token.indent > indent) throw new YamlLiteError('unexpected indentation', token.line)
    if (!token.content.startsWith('-')) break

    const rest = token.content.slice(1).trim()
    index += 1
    if (rest === '') {
      if (index >= tokens.length || tokens[index].indent <= indent) {
        output.push(null)
      } else {
        const [nested, next] = parseBlock(tokens, index, tokens[index].indent)
        output.push(nested)
        index = next
      }
      continue
    }

    if (!rest.includes(':')) {
      output.push(scalar(rest, token.line))
      continue
    }

    const item = {}
    const [firstKey, firstRest] = splitPair(rest, token.line)
    if (firstRest !== '') {
      item[firstKey] = scalar(firstRest, token.line)
    } else if (index < tokens.length && tokens[index].indent > indent) {
      const [nested, next] = parseBlock(tokens, index, tokens[index].indent)
      item[firstKey] = nested
      index = next
    } else {
      item[firstKey] = null
    }

    if (index < tokens.length && tokens[index].indent > indent) {
      const continuationIndent = tokens[index].indent
      const [continuation, next] = parseMap(tokens, index, continuationIndent)
      if (!isPlainObject(continuation)) {
        throw new YamlLiteError('sequence object continuation must be a map', tokens[index].line)
      }
      for (const [key, value] of Object.entries(continuation)) {
        if (Object.hasOwn(item, key)) {
          throw new YamlLiteError(`duplicate key ${JSON.stringify(key)}`, tokens[index].line)
        }
        item[key] = value
      }
      index = next
    }
    output.push(item)
  }
  return [output, index]
}

function parseBlock(tokens, start, indent) {
  const token = tokens[start]
  if (token.indent !== indent) throw new YamlLiteError('unexpected indentation', token.line)
  return token.content.startsWith('-')
    ? parseSequence(tokens, start, indent)
    : parseMap(tokens, start, indent)
}

/** Parse JSON or the deliberately small YAML subset used by Scenario v1. */
export function parseYamlLite(text) {
  try {
    return JSON.parse(text)
  } catch {
    // JSON is a YAML subset; fall through to the human-friendly block parser.
  }
  const tokens = tokenize(text)
  if (tokens.length === 0) throw new YamlLiteError('document is empty')
  const [value, next] = parseBlock(tokens, 0, tokens[0].indent)
  if (next !== tokens.length) throw new YamlLiteError('unexpected trailing content', tokens[next].line)
  return value
}
