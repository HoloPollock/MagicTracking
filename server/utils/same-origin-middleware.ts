import { defineHandler } from 'nitro/h3'
import { AppError } from './errors'
import { isSameOriginRequest } from './same-origin'

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS'])

/** Every `/api/v1` mutation must come from the app's own origin (#129 QA, BACKEND §6). */
export default defineHandler((event) => {
  if (SAFE_METHODS.has(event.req.method)) return
  if (!isSameOriginRequest(event.req.headers, process.env.BETTER_AUTH_URL)) {
    throw new AppError('forbidden', 'This request must come from the app.')
  }
})
