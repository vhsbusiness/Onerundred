/** Mantém a tela atual quando o destino é um quadro pessoal de tarefas. */
export function taskBoardLink(boardId: string, personal: boolean, cardId?: string) {
  const href = "/quadros/" + encodeURIComponent(boardId) + (cardId ? "?card=" + encodeURIComponent(cardId) : "");
  return personal ? { href, target: "_blank", rel: "noopener noreferrer" } : { href };
}
