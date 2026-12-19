// Verifica a cena renderizada sem abrir navegador, consultar a fila ou acessar contas.
/* eslint-disable @typescript-eslint/no-require-imports -- Teste CommonJS do Node 24. */
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { registerHooks } = require("node:module");
const { readFileSync } = require("node:fs");
const { createElement } = require("react");
const { renderToStaticMarkup } = require("react-dom/server");
const ts = require("typescript");

const hook = registerHooks({
  resolve(name, context, next) {
    return next(name === "./orbit-globe" ? "./orbit-globe.ts" : name, context);
  },
  load(url, context, next) {
    if (url.endsWith(".css")) return { source: "", shortCircuit: true, format: "commonjs" };
    if (!url.endsWith(".tsx")) return next(url, context);
    const { outputText } = ts.transpileModule(readFileSync(new URL(url), "utf8"), {
      compilerOptions: { jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
    });
    return { source: outputText, shortCircuit: true, format: "commonjs" };
  },
});
const AgentOrbit = require("../src/components/agents/AgentOrbit.tsx").default;
hook.deregister();
/* eslint-enable @typescript-eslint/no-require-imports */

const names = { offers: "Operador de ofertas", colors: "Subagente de cores", ads: "Google Ads" };
for (const active of [[], ["offers"], ["colors"], ["ads"], ["ads", "offers"], ["offers", "colors", "ads"]]) {
  test("Órbita · " + (active.join(" + ") || "nenhum agente ativo"), () => {
    const working = Object.fromEntries(Object.keys(names).map(name => [name, active.includes(name)]));
    const scene = renderToStaticMarkup(createElement(AgentOrbit, { working }));
    const buttons = scene.match(/<button[^>]*>/g);
    assert.equal(buttons.length, 3);
    for (const [key, name] of Object.entries(names)) {
      const button = buttons.find(tag => tag.includes(name));
      assert.match(button, /aria-haspopup="dialog"/);
      assert.match(button, /aria-keyshortcuts="ArrowLeft ArrowRight"/);
      assert.match(button, working[key] ? /Trabalhando/ : /Em espera/);
    }
    assert.equal((scene.match(/class="agent-orbit-signal"/g) || []).length, active.length);
  });
}
