export class InputError extends Error {}

export function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new InputError('Enter valid form data.')
  return value as Record<string, unknown>
}

export function string(value: unknown, label: string, max: number, required = true, trim = true) {
  if (!required && value === undefined) return ''
  if (typeof value !== 'string') throw new InputError(`Enter ${label}.`)
  const result = trim ? value.trim() : value
  if ((required && !result) || result.length > max || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(result)) {
    throw new InputError(`Enter ${label} using at most ${max} characters.`)
  }
  return result
}

export function singleLine(value: unknown, label: string, max: number, required = true) {
  return string(value, label, max, required).replace(/\s+/g, ' ')
}

export function email(value: unknown, required = true) {
  const result = string(value, 'an email address', 254, required).toLowerCase()
  if (result && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(result)) throw new InputError('Enter a valid email address.')
  return result
}

export function choice<const T extends readonly string[]>(value: unknown, label: string, choices: T): T[number] {
  if (typeof value !== 'string' || !choices.includes(value)) throw new InputError(`Select a valid ${label}.`)
  return value
}

export function integer(value: unknown, label: string, min: number, max: number) {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) {
    throw new InputError(`Enter a valid ${label}.`)
  }
  return value
}

export function date(value: unknown, label: string) {
  const result = string(value, label, 10)
  const instant = new Date(result + 'T00:00:00Z')
  if (!/^[1-9]\d{3}-\d{2}-\d{2}$/.test(result) || isNaN(instant.getTime()) || instant.toISOString().slice(0, 10) !== result) {
    throw new InputError(`Enter a valid ${label}.`)
  }
  return result
}

export function id(value: unknown) {
  if (typeof value !== 'string' || !/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(value)) {
    throw new InputError('Enter a valid record identifier.')
  }
  return value
}

export const maxUnitPrice = 999_999_999
export const maxBill = 9_999_999_999
