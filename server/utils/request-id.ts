import { randomBytes } from 'node:crypto'

/** A random, URL-safe request ID (128 bits, base64url, 22 characters). */
export function createRequestId(): string {
  return randomBytes(16).toString('base64url')
}
