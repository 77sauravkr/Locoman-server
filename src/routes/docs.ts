import express from "express";
import { spec } from "../openapi";

const ENTITIES: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" };
const escape = (value: unknown) => String(value).replace(/[&<>"]/g, (c) => ENTITIES[c]);

// Plain HTML built from the spec: no scripts, so the strict security headers stay as they are.
function page() {
  const tags = new Map<string, string[]>();
  for (const [path, methods] of Object.entries(spec.paths)) {
    for (const [method, operation] of Object.entries(methods)) {
      const fields = operation.requestBody?.content["application/json"]?.schema.properties;
      const errors = Object.keys(operation.responses).filter((code) => code !== "200");
      if (!tags.has(operation.tags[0])) tags.set(operation.tags[0], []);
      tags.get(operation.tags[0])!.push(
        `<tr><td><b>${method.toUpperCase()}</b></td><td><code>${escape(path)}</code></td><td>${escape(operation.summary)}` +
          `${fields ? `<br><small>Body: ${escape(Object.keys(fields).join(", "))}</small>` : ""}</td>` +
          `<td>${operation.security ? "open" : "login"}</td><td><small>${errors.join(" ")}</small></td></tr>`,
      );
    }
  }
  const sections = [...tags]
    .map(([tag, rows]) => `<h2>${escape(tag)}</h2><table><tr><th>Method</th><th>Path</th><th>What it does</th><th>Access</th><th>Errors</th></tr>${rows.join("")}</table>`)
    .join("");
  return `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escape(spec.info.title)}</title>
<style>body{font:15px system-ui;margin:2rem auto;max-width:60rem;padding:0 1rem}table{border-collapse:collapse;width:100%;display:block;overflow-x:auto}td,th{border-bottom:1px solid #ddd;padding:.4rem .6rem;text-align:left;vertical-align:top}</style>
<h1>${escape(spec.info.title)} ${escape(spec.info.version)}</h1><p>${escape(spec.info.description)} <a href="openapi.json">OpenAPI JSON</a></p>${sections}</html>`;
}

const html = page();
const router = express.Router();
router.get("/openapi.json", (req, res) => res.json(spec));
router.get("/docs", (req, res) => res.type("html").send(html));

export default router;
