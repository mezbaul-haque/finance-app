// JSON Schema fragments for Fastify's built-in request validation.

export const id = { type: 'string', pattern: '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' } as const
export const nullableId = { anyOf: [id, { type: 'null' }] } as const
export const date = { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$' } as const
export const nullableDate = { anyOf: [date, { type: 'null' }] } as const
export const month = { type: 'string', pattern: '^\\d{4}-\\d{2}$' } as const
export const kind = { type: 'string', enum: ['income', 'expense'] } as const
export const amount = { type: 'integer', minimum: 1, maximum: 999_999_999_999 } as const
export const signedAmount = { type: 'integer', minimum: -999_999_999_999, maximum: 999_999_999_999 } as const
export const shortText = (max: number) => ({ anyOf: [{ type: 'string', maxLength: max }, { type: 'null' }] }) as const
export const name = { type: 'string', minLength: 1, maxLength: 80 } as const
export const time = { anyOf: [{ type: 'string', pattern: '^([01]\\d|2[0-3]):[0-5]\\d$' }, { type: 'null' }] } as const
export const color = { type: 'string', pattern: '^#[0-9A-Fa-f]{6}$' } as const
export const requestId = { type: 'string', minLength: 8, maxLength: 100, pattern: '^[A-Za-z0-9:_-]+$' } as const

export const idParams = { type: 'object', required: ['id'], properties: { id } } as const

export const object = (properties: Record<string, unknown>, required: string[] = []) =>
  ({ type: 'object', additionalProperties: false, properties, required }) as const
