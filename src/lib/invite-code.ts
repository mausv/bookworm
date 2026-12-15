import { createHash, timingSafeEqual } from 'node:crypto'
import { APIError } from 'better-auth/api'

function digest(value: string) {
  return createHash('sha256').update(value).digest()
}

export function assertValidInviteCode(provided: unknown, expected: string | undefined) {
  if (
    !expected ||
    typeof provided !== 'string' ||
    !timingSafeEqual(digest(provided), digest(expected))
  ) {
    throw new APIError('FORBIDDEN', { message: 'Invalid invite code' })
  }
}
