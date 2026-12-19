// O controlador permanece na aba e no documento criados pelo conector.
// O código é enviado uma vez como texto, nunca como uma expressão.
function editorController(expected, customerOnPage) {
  let stage = "create", openedMenu = false, checked, inserted, editor, opener, menuPage, runPage, polls = 0;
  const visible = el => el.getClientRects().length > 0 && !el.closest?.('[inert], [aria-hidden="true"]');
  const all = selector => [...document.querySelectorAll(selector)].filter(visible);
  const label = el => (el.getAttribute("aria-label") || el.getAttribute("title") || el.innerText || "")
    .replace(/\s+/g, " ").trim();
  const disabled = el => el.disabled || el.getAttribute("aria-disabled") === "true";
  const editors = () => all('.CodeMirror, .monaco-editor, .ace_editor, textarea[aria-label], textarea[data-language="javascript"]')
    .filter(el => !el.parentElement?.closest(".CodeMirror, .monaco-editor, .ace_editor"))
    .filter(el => el.tagName !== "TEXTAREA" || /^(?:script|script editor|editor de script|código do script|script code|javascript)$/i.test(label(el)));
  const actions = 'button, [role="button"], [role="menuitem"], material-button, material-fab, material-menu-item, material-select-dropdown-item, material-dropdown-select-item, material-list-item';
  const commands = () => all(actions).filter(el =>
    !el.closest?.('tr, [role="row"], nav, [role="navigation"], .CodeMirror, .monaco-editor, .ace_editor'));
  const unique = nodes => nodes.filter(el => !nodes.some(other => other !== el && el.contains?.(other)));
  const page = () => location.href + "\n" + document.title;
  // Somente na barra da lista de scripts, nunca no filtro, numa linha ou no menu global.
  function isAdd(el) {
    const name = label(el);
    if (/^(?:add (?:a )?script|create (?:a )?script|adicionar (?:um )?(?:novo )?script|criar (?:um )?script|open create menu|abrir menu de criação)$/i.test(name)) return true;
    if (!/^scripts?\s*[-–]/i.test(document.title.trim()) ||
        !el.closest?.('[role="toolbar"], material-fab, .fab, .mat-fab, [class*="toolbar"], [class*="action-bar"], [class*="fab-button"]') ||
        el.closest?.('form, [role="search"], [role="menu"], [class*="filter"]')) return false;
    if (/^(?:add|adicionar|criar|create|novo|new|\+|add_circle)$/i.test(name)) return true;
    if (name) return false;
    const icon = el.querySelector?.('material-icon, mat-icon, .material-icons, .material-symbols-outlined');
    return /^(?:add|add_circle|\+)$/i.test(icon?.textContent?.trim() || "") ||
      !!el.querySelector?.('[data-icon="add"], [aria-label="+"], [icon="add"]');
  }
  function accountMatches() {
    if (checked) {
      const same = checked.page === page() && Date.now() < checked.until;
      checked = undefined;
      return same ? "" : "identity";
    }
    const id = customerOnPage(openedMenu, "editor");
    if (id === "menu-opened") openedMenu = true;
    if (!id || id === "menu-opened") return "account";
    openedMenu = false;
    return id === expected ? "" : "identity";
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
  function confirmation(dialogs) {
    // Jamais procurar "Executar" outra vez na página. Somente o botão do
    // diálogo identificado e vinculado ao clique anterior nesta mesma aba.
    if (!dialogs.length) return ++polls < 6 ? "confirm" : "submitted";
    if (dialogs.length !== 1 || runPage !== page() || editor.isConnected === false ||
        !sameText(model(editor).getValue(), inserted)) return "uncertain";
    const dialog = dialogs[0];
    const heading = dialog.getAttribute("aria-label") || dialog.querySelector?.('[role="heading"], h1, h2, h3')?.innerText || "";
    const title = heading.replace(/\s+/g, " ").trim();
    const choice = /^visualizar antes de executar\?$/i.test(title) ? /^executar sem visualizar$/i
      : /^preview before running\?$/i.test(title) ? /^run without preview$/i
      : /^(?:executar (?:o |este )?script|run (?:this |the )?script)\??$/i.test(title)
        ? /^(?:run|run script|executar|executar script)$/i : null;
    if (!choice) return "uncertain";
    const confirm = unique([...dialog.querySelectorAll(actions)].filter(el =>
      visible(el) && choice.test(label(el))));
    if (confirm.length !== 1 || disabled(confirm[0])) return "uncertain";
    stage = "submitted";
    confirm[0].click();
    return "submitted";
  }
  return function step(input) {
    if (location.origin !== "https://ads.google.com" || location.hostname !== "ads.google.com" ||
        !/^\/aw\/bulk\/scripts\/(?:management|edit(?:\/new)?|create|new|editor)\/?$/.test(location.pathname) ||
        hasExistingId()) return "editor";
    if (input !== undefined) {
      if (stage !== "blank" || !editor || inserted) return "editor";
      inserted = input;
    }
    // O seletor da conta também pode ser um diálogo. Feche só o que abrimos
    // e aguarde a barra reaparecer antes de interagir com o editor.
    if (openedMenu) {
      const account = accountMatches();
      if (account) return account;
      checked = { page: page(), until: Date.now() + 3000 };
      return "wait";
    }
    const list = /\/management\/?$/.test(location.pathname);
    const buttons = commands();
    const auth = [...buttons, ...all('a, [role="link"]')].some(el =>
      /^(?:(?:authorize|authorise|autorizar)(?: (?:now|agora|script|o script|o acesso|acesso))?|grant access|conceder acesso)$/i.test(label(el)));
    // O Google Ads mantém contêineres de diálogo vazios mesmo fora de um modal.
    // getClientRects() pode incluir esses recipientes com área zero.
    const dialogs = all('[role="dialog"], [role="alertdialog"], dialog[open]').filter(el => {
      const box = el.getBoundingClientRect?.();
      if (box && (box.width <= 0 || box.height <= 0)) return false;
      if (el.innerText !== "" || !el.querySelector || el.getAttribute("aria-modal") === "true") return true;
      return !!el.querySelector('input, button, [role="button"], iframe, [role="alert"], [role="listbox"]');
    });
    // A faixa de autorização já fica visível no editor vazio. Primeiro prepare
    // o código, para o Google mostrar ao usuário as permissões do script correto.
    if (auth && (dialogs.length || (stage !== "blank" && stage !== "menu"))) return "authorize";
    if (stage === "confirm") return confirmation(dialogs);
    if (dialogs.length && (stage !== "menu" || dialogs.length !== 1)) return "wait";
    const nodes = editors();
    if (stage === "menu" && (!list || nodes.length)) {
      if (dialogs.length) return "editor";
      stage = "blank";
    }
    if (stage === "create" || stage === "menu") {
      if (!list || nodes.length) return "editor";
      const fresh = unique(buttons.filter(el => el !== opener &&
        (stage !== "menu" || !/^(?:true|menu)$/i.test(el.getAttribute("aria-haspopup") || "")) &&
        /^(?:(?:\+|add)\s*)?(?:new script|novo script|criar (?:um )?novo script|create (?:a )?new script)$/i.test(label(el))));
      if (dialogs.length && (fresh.length !== 1 || !dialogs[0].contains(fresh[0]))) return "editor";
      const targets = stage === "create" && !fresh.length ? unique(buttons.filter(isAdd)) : fresh;
      if (targets.length > 1) return "editor";
      if (!targets.length || disabled(targets[0])) return "wait";
      // Abrir o avatar aqui fecharia o menu que acabamos de abrir. A conta
      // será lida de novo antes de preencher o editor e antes de executar.
      if (stage === "menu") {
        if (menuPage !== page()) return "identity";
      } else {
        const account = accountMatches();
        if (account) return account;
        // Em português o botão da barra e o item interno podem se chamar
        // "Novo script". É a mudança de tela que comprova a abertura do editor.
        menuPage = page();
        opener = targets[0];
      }
      stage = stage === "create" ? "menu" : "blank";
      targets[0].click();
      return "wait";
    }
    if (stage === "submitted" || nodes.length > 1 || (editor && nodes[0] !== editor)) return "editor";
    if (!nodes.length) return "wait";
    const names = all('input[aria-label],input[placeholder]').filter(el =>
      /^(?:script name|nome do script)\s*:?$/i.test(label(el) || el.placeholder));
    if (list && !names.length) return "wait";
    const target = model(nodes[0]);
    if (!target || typeof target.getValue !== "function" || typeof target.setValue !== "function") return "wait";
    const run = unique(buttons.filter(el =>
      /^(?:run|run script|run script now|executar|executar script|executar script agora|executar agora)$/i.test(label(el))));
    if (run.length > 1) return "editor";
    if (stage === "blank") {
      if (names.length > 1 || names.some(el => !/^(?:untitled script|unnamed script|script sem título|script sem nome)?$/i.test(el.value.trim())) ||
          !/^\s*(?:function\s+main\s*\(\s*\)\s*\{\s*\}\s*;?)?\s*$/.test(target.getValue())) return "editor";
      const account = accountMatches();
      if (account) return account;
      if (!editor) {
        editor = nodes[0];
        return "insert";
      }
      if (!inserted) return "editor";
      stage = "run";
      target.setValue(inserted);
      return sameText(target.getValue(), inserted) ? "wait" : "editor";
    }
    if (!sameText(target.getValue(), inserted)) return "editor";
    if (auth) return "authorize";
    if (!run.length || disabled(run[0])) return "wait";
    if (stage === "run") {
      stage = "ready";
      return "ready";
    }
    const account = accountMatches();
    if (account) return account;
    runPage = page();
    stage = "confirm";
    run[0].click();
    return "confirm";
  };
}

async function submitNewScript(call, sleep, customerOnPage, { customerId, script }) {
  let command = "wait", waits = 0, consecutive = 0, mayClick = false, clicked = false, sawAuth = false;
  try {
    const result = await call("Runtime.evaluate", {
      expression: "(" + editorController.toString() + ")(" + JSON.stringify(customerId) + "," + customerOnPage.toString() + ")",
      returnByValue: false, silent: true,
    });
    const objectId = result?.objectId;
    if (result?.type !== "function" || typeof objectId !== "string" || !objectId) return "editor";
    const deadline = Date.now() + 240_000;
    for (let index = 0; index < 500 && Date.now() < deadline; index++) {
      const reply = await call("Runtime.callFunctionOn", {
        objectId, functionDeclaration: "function (input) { return this(input); }",
        arguments: command === "insert" ? [{ value: script }] : [],
        returnByValue: true, silent: true, userGesture: false,
      });
      consecutive = reply?.value === command ? consecutive + 1 : 1;
      command = reply?.value;
      if (command === "submitted") return command;
      if (command === "confirm") clicked = true;
      if (command === "ready") mayClick = true;
      if (command === "authorize") sawAuth = true;
      if (!["wait", "insert", "authorize", "account", "ready", "confirm"].includes(command)) {
        if (clicked || command === "uncertain") return "uncertain";
        return command === "identity" ? command : "editor";
      }
      // Reaja logo a controles disponíveis. Se a tela não mudar, retome o
      // intervalo normal, preservando o tempo máximo de carga do editor.
      const delay = command === "authorize" ? 1000
        : command === "insert" || command === "ready" ? 0
        : command === "confirm" ? (consecutive === 1 ? 100 : 600)
        : consecutive <= 3 ? 100 : 500;
      if (!clicked && !sawAuth && (waits += delay) > 45_000) break;
      if (delay) await sleep(delay);
    }
  } catch {
    // Sem resposta do comando capaz de executar, não é seguro repetir.
    if (mayClick) return "uncertain";
  }
  if (clicked) return "uncertain";
  if (command === "account") return "identity";
  return sawAuth ? "authorization" : "editor";
}

module.exports = { submitNewScript };
