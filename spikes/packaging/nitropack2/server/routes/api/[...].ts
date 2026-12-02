// Any /api/** path without a handler: JSON 404, never the SPA shell.
export default defineEventHandler((event) => {
  setResponseStatus(event, 404);
  return { error: { code: "not_found", message: "No such API route" } };
});
