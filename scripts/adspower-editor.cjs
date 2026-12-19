// Somente na aba criada pelo conector. O controlador permanece no mesmo documento.
// O código é um argumento de texto enviado uma vez ao editor, nunca uma expressão.
function editorController(expected, customerOnPage) {
  let stage = "create", openedMenu = false, inserted, editor;
  const visible = el => el.getClientRects().length > 0 && !el.closest?.('[inert], [aria-hidden="true"]');
  const all = selector => [...document.querySelectorAll(selector)].filter(visible);
  const label = el => (el.getAttribute("aria-label") || el.getAttribute("title") || el.innerText || "")
    .replace(/\s+/g, " ").trim();
  const disabled = el => el.disabled || el.getAttribute("aria-disabled") === "true";
  const editors = () => all('.CodeMirror, .monaco-editor, .ace_editor, textarea[aria-label], textarea[data-language="javascript"]')
    .filter(el => !el.parentElement?.closest(".CodeMirror, .monaco-editor, .ace_editor"))
    .filter(el => el.tagName !== "TEXTAREA" || /^(?:script|script editor|editor de script|código do script|script code|javascript)$/i.test(label(el)));
  const commands = () => all('button, [role="button"], [role="menuitem"], material-button, material-fab')
    .filter(el => !el.closest?.('tr, [role="row"], .CodeMirror, .monaco-editor, .ace_editor'));
  function accountMatches() {
    const id = customerOnPage(openedMenu, "editor");
    if (id === "menu-opened") openedMenu = true;
    if (!id || id === "menu-opened") return "wait";
    openedMenu = false;
    return id === expected ? "" : "invalid";
  }
  function model(node) {
    if (node.CodeMirror) return node.CodeMirror;
    if (node.matches?.(".monaco-editor")) {
      const matches = globalThis.monaco?.editor?.getEditors?.().filter(item => {
        const root = item.getDomNode();
        return root === node || node.contains(root) || root?.contains(node);
      });
      return matches?.length === 1 ? matches[0] : null;
    }
    if (node.matches?.(".ace_editor") && node.querySelector(".ace_scroller")) return globalThis.ace?.edit(node);
    if (node.tagName === "TEXTAREA" && !node.readOnly && !disabled(node)) return {
      getValue: () => node.value,
      setValue: text => {
        Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set.call(node, text);
        node.dispatchEvent(new Event("input", { bubbles: true }));
        node.dispatchEvent(new Event("change", { bubbles: true }));
      },
    };
    return null;
  }
  const sameText = (a, b) => a.replace(/\r\n/g, "\n") === b.replace(/\r\n/g, "\n");
  // Mesmo um editor vazio de um script salvo deve permanecer intocado.
  function hasExistingId() {
    const query = new URLSearchParams(location.search);
    return !!location.hash || [...query].some(([k, v]) =>
      /^(?:id|script|script[-_]?id)$/i.test(k) && !["", "0", "-1", "new"].includes(v));
  }
  return function step(input) {
    if (location.origin !== "https://ads.google.com" || location.hostname !== "ads.google.com" ||
        !/^\/aw\/bulk\/scripts\/(?:management|edit|create|new|editor)\/?$/.test(location.pathname) ||
        hasExistingId()) return "invalid";
    if (input !== undefined) {
      if (stage !== "blank" || !editor || inserted) return "invalid";
      inserted = input;
    }
    const list = /\/management\/?$/.test(location.pathname);
    const buttons = commands();
    const auth = buttons.some(el =>
      /^(?:(?:authorize|authorise|autorizar)(?: (?:now|agora|script|o script))?|grant access|conceder acesso)$/i.test(label(el)));
    const dialogs = all('[role="dialog"], [role="alertdialog"], dialog[open]');
    if (dialogs.length) return auth ? "authorize" : "invalid";
    if (stage === "create" || stage === "menu") {
      if (!list || editors().length) return "invalid";
      const fresh = buttons.filter(el => /^(?:new script|novo script|criar novo script|create new script)$/i.test(label(el)));
      const add = buttons.filter(el =>
        /^(?:add script|add a script|create script|adicionar script|criar script|adicionar um script|novo script|new script|open create menu|abrir menu de criação)$/i.test(label(el)) ||
        (el.matches?.('material-fab, [role="button"].fab') && /^(?:add|adicionar|\+)$/i.test(label(el))));
      const targets = stage === "create" && !fresh.length ? add : fresh;
      if (targets.length > 1) return "invalid";
      if (!targets.length || disabled(targets[0])) return "wait";
      const account = accountMatches();
      if (account) return account;
      stage = fresh.length ? "blank" : "menu";
      targets[0].click();
      return "wait";
    }
    if (stage === "submitted") return "invalid";
    const nodes = editors();
    if (nodes.length > 1 || (editor && nodes[0] !== editor)) return "invalid";
    if (!nodes.length) return auth ? "authorize" : "wait";
    if (list && !all('input[aria-label],input[placeholder]').some(el =>
      /^(?:script name|nome do script)$/i.test(label(el) || el.placeholder))) return "invalid";
    const target = model(nodes[0]);
    if (!target || typeof target.getValue !== "function" || typeof target.setValue !== "function") return "invalid";
    const run = buttons.filter(el =>
      /^(?:run|run script|run script now|executar|executar script|executar script agora|executar agora)$/i.test(label(el)));
    if (run.length > 1) return "invalid";
    if (stage === "blank") {
      const names = all('input[aria-label],input[placeholder]').filter(el =>
        /^(?:script name|nome do script)$/i.test(label(el) || el.placeholder));
      if (names.length > 1 || names.some(el => !/^(?:untitled script|script sem título)?$/i.test(el.value.trim())) ||
          !/^\s*(?:function\s+main\s*\(\s*\)\s*\{\s*\}\s*;?)?\s*$/.test(target.getValue())) return "invalid";
      const account = accountMatches();
      if (account) return account;
      if (!editor) {
        editor = nodes[0];
        return "insert";
      }
      if (!inserted) return "invalid";
      stage = "run";
      target.setValue(inserted);
      return sameText(target.getValue(), inserted) ? "wait" : "invalid";
    }
    if (!sameText(target.getValue(), inserted)) return "invalid";
    if (auth) return "authorize";
    if (!run.length || disabled(run[0])) return "wait";
    const account = accountMatches();
    if (account) return account;
    stage = "submitted";
    run[0].click();
    return "submitted";
  };
}

async function submitNewScript(call, sleep, customerOnPage, { customerId, script }) {
  const result = await call("Runtime.evaluate", {
    expression: "(" + editorController.toString() + ")(" + JSON.stringify(customerId) + "," + customerOnPage.toString() + ")",
    returnByValue: false, silent: true,
  });
  const objectId = result?.objectId;
  if (result?.type !== "function" || typeof objectId !== "string" || !objectId) return false;
  const deadline = Date.now() + 240_000;
  let command = "wait", waits = 0;
  for (let index = 0; index < 300 && Date.now() < deadline; index++) {
    const reply = await call("Runtime.callFunctionOn", {
      objectId, functionDeclaration: "function (input) { return this(input); }",
      arguments: command === "insert" ? [{ value: script }] : [],
      returnByValue: true, silent: true, userGesture: false,
    });
    command = reply?.value;
    if (command === "submitted") return true;
    if (!["wait", "insert", "authorize"].includes(command)) return false;
    if (command !== "authorize" && ++waits > 60) return false;
    await sleep(command === "authorize" ? 1000 : 500);
  }
  return false;
}

module.exports = { submitNewScript };
