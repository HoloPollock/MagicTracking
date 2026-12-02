// Without this, Nitro 3's index.html renderer answers unknown /api paths with 200 HTML.
import { defineHandler } from "nitro/h3";
export default defineHandler((event) => {
  event.res.status = 404;
  return { error: { code: "not_found", message: "No such API route" } };
});
