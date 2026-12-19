// Renderiza o cartão real sem navegador, servidor, banco ou pedido ao Google.
"use strict";
/* eslint-disable @typescript-eslint/no-require-imports -- Teste CommonJS do Node 24. */
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { registerHooks } = require("node:module");
const { readFileSync } = require("node:fs");
const { resolve } = require("node:path");
const { createElement } = require("react");
const { renderToStaticMarkup } = require("react-dom/server");
const ts = require("typescript");

const hook = registerHooks({
  resolve(name, context, next) {
    if (name.startsWith("@/")) {
      const path = resolve(__dirname, "../src", name.slice(2)) + (name.startsWith("@/components/") ? ".tsx" : ".ts");
      return next(path, context);
    }
    return next(name === "./Modal" ? "./Modal.tsx" : name, context);
  },
  load(url, context, next) {
    if (!url.endsWith(".tsx")) return next(url, context);
    const { outputText } = ts.transpileModule(readFileSync(new URL(url), "utf8"), {
      compilerOptions: { jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
    });
    return { source: outputText, shortCircuit: true, format: "commonjs" };
  },
});
const { ProfileVideo } = require("../src/components/agents/AdsVideo.tsx");
hook.deregister();
/* eslint-enable @typescript-eslint/no-require-imports */

function render(changes, status = "ads", cloudReady = true) {
  const order = {
    id: "ads-test", profileNo: "115", customerId: "1234567890", business: "Loja",
    domain: "example.org", page: { prompt: "Paisagem", link: "https://example.org/store" },
    automatic: true, videoTitle: "Luz", description: "Descrição", ...changes,
  };
  const view = { status, order, message: "", version: "2026-01-01T00:00:00.000Z" };
  return renderToStaticMarkup(createElement(ProfileVideo, { view, cloudReady })).replace(/<svg.*?<\/svg>/gs, "");
}

test("tentativa antiga ou incerta sem MP4 avisa sobre a cobrança e permite usar um link próprio", () => {
  for (const changes of [{ uploadPending: true }, { videoFailure: "uncertain" }]) {
    const card = render(changes);
    assert.match(card, /sem MP4|nenhum MP4|MP4 não foi salvo/i);
    assert.match(card, /pode ter sido cobrada|pode ter havido cobrança/i);
    assert.match(card, /tentar novamente/i);
    assert.match(card, /<input type="url"[^>]*>/);
    assert.doesNotMatch(card, /Confira seus downloads|Gerar outro MP4|Baixar MP4|Publique o vídeo/i);
  }
});

test("recusa confirmada oferece uma nova tentativa sem sugerir que já existe um arquivo", () => {
  const card = render({ videoFailure: "rejected" });
  assert.match(card, /recusad[ao]/i);
  assert.match(card, /tentar novamente/i);
  assert.doesNotMatch(card, /pode ter sido cobrada|Baixar MP4|Publique o vídeo/i);
});

test("enquanto aguarda ou gera o MP4, mostra a etapa em andamento e impede nova geração", () => {
  for (const [status, label] of [["adsQueued", "na fila"], ["adsBusy", "Gerando"]]) {
    const card = render({ uploadPending: status === "adsBusy" }, status);
    assert.match(card, new RegExp('<button[^>]*disabled[^>]*>[^<]*' + label, "i"));
    assert.doesNotMatch(card, /tentar novamente|pode ter sido cobrada|Publique o vídeo/i);
  }
});

test("um arquivo salvo tem precedência sobre avisos antigos e pode ser baixado mesmo sem conexão ao Google", () => {
  const card = render({ mp4Ready: true, videoFailure: "uncertain" }, "ads", false);
  assert.match(card, /<button(?![^>]*disabled)[^>]*>\s*Baixar MP4/i);
  assert.match(card, /Publique o vídeo.*perfil 115/i);
  assert.doesNotMatch(card, /tentar novamente|pode ter sido cobrada|Conecte o Google/i);
});

test("antes da primeira geração oferece o custo e o campo de link sem pressupor um arquivo", () => {
  const card = render({ automatic: false });
  assert.match(card, /Gerar e baixar MP4/i);
  assert.match(card, /US\$/);
  assert.match(card, /Link do vídeo no YouTube/);
  assert.doesNotMatch(card, /Publique o vídeo|tentar novamente/i);
});

test("o cartão informa a orientação vertical antes de solicitar uma geração", () => {
  assert.match(render({}), /9:16/);
});
