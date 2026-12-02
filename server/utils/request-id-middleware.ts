import { defineHandler } from 'nitro/h3'
import { createRequestId } from './request-id'

/** Gives every API request an ID, echoed in the `x-request-id` header. */
export default defineHandler((event) => {
  const requestId = createRequestId()
  event.context.requestId = requestId
  event.res.headers.set('x-request-id', requestId)
})
