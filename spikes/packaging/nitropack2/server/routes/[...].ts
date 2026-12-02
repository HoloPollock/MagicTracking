// SPA fallback for every non-API path that is not a static file.
export default defineEventHandler(async (event) => {
  setHeader(event, "content-type", "text/html; charset=utf-8");
  return await useStorage("assets:spa").getItem<string>("index.html");
});
