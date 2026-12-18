#!/bin/zsh
set -eu
cd "${0:A:h}/.."
NODE="$HOME/.nvm/versions/node/v24.22.0/bin/node"
if [[ ! -x "$NODE" ]]; then
  NODE="$(command -v node || true)"
fi
if [[ -z "$NODE" ]] || ! "$NODE" -e 'process.exit(Number(process.versions.node.split(".")[0]) >= 24 ? 0 : 1)'; then
  echo "Instale o Node.js 24 para usar o conector."
  exit 1
fi
printf 'Quais perfis do AdsPower deseja liberar nesta sessão? Digite os números separados por espaço.\n'
read -r answer
typeset -a args
args=()
for number in ${=answer}; do
  if [[ ! "$number" =~ ^[1-9][0-9]{0,9}$ ]]; then
    echo "Use apenas números de perfis separados por espaço."
    exit 1
  fi
  args+=("--profile=$number")
done
echo "Mantenha o AdsPower aberto e esta janela ativa. Para encerrar, pressione Ctrl+C."
exec "$NODE" scripts/adspower-local.cjs "${args[@]}"
