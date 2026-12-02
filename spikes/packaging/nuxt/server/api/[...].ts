// Without this, the Nuxt SPA renderer answers unknown /api paths with 200 HTML.
// Return JSON directly: createError() would render Nuxt's HTML error page for Accept: text/html.
export default defineEventHandler((event) => {
  setResponseStatus(event, 404);
  return { error: { code: "not_found", message: "No such API route" } };
});
