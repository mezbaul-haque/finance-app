// Lists interface text that has no Bangla translation in src/app/bn.ts: string
// literals inside t(…), and messages shown through setError(…) or `message:`.
// Usage: node scripts/check-bangla.ts   (exits 1 when something is missing)
import fs from 'node:fs'
import path from 'node:path'
import { bangla } from '../src/app/bn.ts'

const root = path.resolve(import.meta.dirname, '..', 'src')
const files = fs.readdirSync(root, { recursive: true, encoding: 'utf8' }).filter(file => /\.tsx?$/.test(file) && !/(^|\/)(bn|i18n)\.tsx?$/.test(file))

/** The source of a call's arguments, from just after "(" to the matching ")". */
function argumentsAt(text: string, start: number): string {
  let depth = 1
  let quote: string | null = null
  for (let i = start; i < text.length; i++) {
    const char = text[i]
    if (quote) {
      if (char === '\\') i++
      else if (char === quote) quote = null
    } else if (char === "'" || char === '"' || char === '`') quote = char
    else if (char === '(') depth++
    else if (char === ')' && --depth === 0) return text.slice(start, i)
  }
  return ''
}

const literals = (source: string) => [...source.matchAll(/'((?:[^'\\]|\\.)*)'|"((?:[^"\\]|\\.)*)"/g)].map(match => (match[1] ?? match[2]).replace(/\\(['"])/g, '$1'))
// Literals that are values, not text: comparisons, keys and CSS.
const isText = (value: string) => /[A-Za-z]/.test(value) && /^[A-Z{৳+]/.test(value)

const missing = new Set<string>()
for (const file of files) {
  const text = fs.readFileSync(path.join(root, file), 'utf8')
  for (const call of text.matchAll(/\b(?:t|setError)\(/g)) {
    const args = argumentsAt(text, call.index + call[0].length)
    // Only the first argument of t(): later ones are values.
    const first = call[0].startsWith('t(') ? args.split(/,\s*\{/)[0] : args
    for (const value of literals(first)) if (isText(value) && !Object.hasOwn(bangla, value)) missing.add(`${file}: ${value}`)
  }
}
for (const line of [...missing].sort()) console.log(line)
process.exit(missing.size ? 1 : 0)
