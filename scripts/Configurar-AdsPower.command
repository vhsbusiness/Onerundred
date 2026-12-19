#!/bin/zsh -f
# Uma instalação por usuário do Mac. Não abre perfis, não grava chaves nem usa sudo.
set -eu -o pipefail
umask 077
export PATH="/usr/bin:/bin:/usr/sbin:/sbin"
label="com.onerundred.adspower"
domain="gui/$UID"
support="$HOME/Library/Application Support/Onerundred"
agents="$HOME/Library/LaunchAgents"
plist="$agents/$label.plist"
script="$support/adspower-local.cjs"
base="${0:A:h}"
connectorModules=(adspower-visual.cjs adspower-buttons.cjs adspower-goals.cjs adspower-campaign.cjs adspower-flow.cjs adspower-local.cjs)
legacy="$support/adspower-editor.cjs"
targets=("$support/adspower-vision" "$plist" "$legacy" "$support/ads-ultima-etapa.txt")
for mod in "${connectorModules[@]}"; do targets+=("$support/$mod"); done
node="$HOME/.nvm/versions/node/v24.22.0/bin/node"

fail() { print -u2 -- "$1"; exit 1; }
[[ $UID != 0 && "$HOME" == /Users/* ]] || fail "Execute na sua sessão normal do Mac."
if [[ $# == 0 ]]; then
  print "Digite instalar para aceitar o perfil informado em cada pedido de app.onerundred.com e iniciar com o Mac."
  print "O conector usará os botões da conta conferida do Google Ads para configurar metas e campanhas conforme cada ordem."
  print "Digite remover para desativar o conector automático ou pressione Enter para sair."
  read -r action
  [[ -n "$action" ]] || exit 0
  set -- "$action"
fi
[[ $# == 1 && ( "$1" == instalar || "$1" == remover ) ]] || fail "Use instalar ou remover."
for dir in "$agents" "$support"; do
  [[ ! -L "$dir" && ( ! -e "$dir" || ( -d "$dir" && -O "$dir" ) ) ]] || fail "Confira o diretório do conector."
done
for file in "${targets[@]}"; do
  [[ ! -L "$file" && ( ! -e "$file" || ( -f "$file" && -O "$file" ) ) ]] || fail "Confira os arquivos do conector."
done
if [[ -e "$plist" ]]; then
  [[ "$(plutil -extract Label raw "$plist")" == "$label" && "$(plutil -extract ProgramArguments.1 raw "$plist")" == "$script" ]] || fail "Existe outra configuração com esse nome."
fi
loaded() { launchctl print "$domain/$label" >/dev/null 2>&1; }
if [[ "$1" == remover ]]; then
  if loaded; then launchctl bootout "$domain/$label"; fi
  for file in "${targets[@]}"; do
    if [[ -f "$file" ]]; then unlink "$file"; fi
  done
  print "Conector automático removido. Seus perfis e ordens foram preservados."
  exit 0
fi

[[ -x "$node" ]] || fail "Instale o Node 24.22.0 pelo nvm."
for mod in "${connectorModules[@]}"; do "$node" --check "$base/$mod"; done
if ! loaded && lsof -nP -iTCP:3218 -sTCP:LISTEN -t >/dev/null; then
  fail "Encerre o conector manual antes de instalar o automático."
fi
mkdir -p "$agents" "$support"
work=$(mktemp -d "$support/instalacao.XXXXXXXX")
for mod in "${connectorModules[@]}"; do install -m 600 "$base/$mod" "$work/$mod"; done
/usr/bin/xcrun swiftc -O "$base/adspower-vision.swift" -o "$work/adspower-vision" || fail "Confira as ferramentas Swift do Mac. A versão anterior foi preservada."
chmod 700 "$work/adspower-vision"
"$node" -e '
  const [Label, script] = process.argv.slice(1);
  console.log(JSON.stringify({
    Label, ProgramArguments: [process.execPath, script, "--profiles-from-orders"],
    RunAtLoad: true, KeepAlive: { SuccessfulExit: false }, ThrottleInterval: 15,
    ProcessType: "Background"
  }))' "$label" "$script" | plutil -convert xml1 -o "$work/$label.plist" -
plutil -lint -s "$work/$label.plist"
if loaded; then launchctl bootout "$domain/$label"; fi
mv "$work/adspower-vision" "$support/adspower-vision"
for mod in "${connectorModules[@]}"; do mv "$work/$mod" "$support/$mod"; done
if [[ -f "$legacy" ]]; then unlink "$legacy"; fi
mv "$work/$label.plist" "$plist"
rmdir "$work"
launchctl bootstrap "$domain" "$plist"
for attempt in {1..30}; do
  if curl -fsS --noproxy '*' --max-time 1 -X OPTIONS http://127.0.0.1:3218/execute \
    -H 'Origin: https://app.onerundred.com' -H 'Access-Control-Request-Method: POST' \
    -H 'Access-Control-Request-Headers: content-type, x-onerundred-local' >/dev/null 2>&1; then
    print "Conector ativo. Mantenha o AdsPower aberto e escolha o perfil no Onerundred."
    exit 0
  fi
  sleep 0.2
done
fail "O conector não respondeu. Confira a porta 3218 e os itens de início do Mac."
