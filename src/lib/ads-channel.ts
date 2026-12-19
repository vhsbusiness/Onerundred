import type { Prisma } from "@/generated/prisma/client";
import { personalBoard } from "./agent-jobs";
import type { AdsOrder } from "./ads-types";
import { todayKey } from "./time";

type Tx = Prisma.TransactionClient;

const missing = "Defina uma lista de alta prioridade em um quadro de tarefas privado e tente novamente.";
const blocked =
  "A tarefa do canal está indisponível. Confira se ela está no quadro privado original e restaure-a se foi arquivada.";

// A publicação e a vinculação do cartão pessoal são gravadas na mesma transação.
// A chave (jobId, position) só admite um vínculo por ordem, inclusive após uma nova consulta.
export async function channelTask(tx: Tx, userId: string, o: AdsOrder): Promise<{ message?: string; newTaskId?: string }> {
  const board = personalBoard(userId);
  const step = await tx.agentStep.findUnique({ where: { jobId_position: { jobId: o.id, position: 0 } } });
  if (step?.cardId) {
    const task = await tx.card.findFirst({
      where: { id: step.cardId, list: { board: { ...board, id: step.boardId } } },
      select: { completedAt: true, archivedAt: true },
    });
    if (!task || (!task.completedAt && task.archivedAt)) {
      o.channelBlocked = true;
      return { message: blocked };
    }
    delete o.channelBlocked;
    if (!task.completedAt) return { message: "Aguardando você concluir a tarefa de criação do canal do YouTube." };
    await tx.agentStep.update({ where: { id: step.id }, data: { done: true } });
    return {};
  }
  if (step || o.channelTask || !o.profileNo || !/^\d{10}$/.test(o.customerId) || !o.page?.link) return { message: blocked };

  const lists = await tx.list.findMany({
    where: { board, priority: 1, kind: { in: ["today", "normal"] } },
    select: { id: true, boardId: true, name: true, kind: true, board: { select: { name: true } } },
  });
  const today = lists.filter((l) => l.kind === "today");
  const list = today.length === 1 ? today[0] : lists.length === 1 ? lists[0] : null;
  if (!list)
    return {
      message: lists.length > 1 ? "Há várias listas prioritárias. Marque uma delas como Hoje e tente novamente." : missing,
    };

  const account = o.customerId.replace(/^(\d{3})(\d{3})(\d{4})$/, "$1-$2-$3");
  const title = "Criar canal do YouTube · Perfil AdsPower " + o.profileNo + " · Google Ads " + account;
  const last = await tx.card.aggregate({ where: { listId: list.id }, _max: { position: true } });
  const card = await tx.card.create({
    data: {
      title,
      description: [
        "Abra o perfil " + o.profileNo + " do AdsPower e use o mesmo e-mail da conta Google Ads " + account + ".",
        "Crie o canal do YouTube para " + o.business + ". Você encontra a logo no editor do Easefy.",
        o.page.editor,
        "Página da ordem · " + o.page.link,
        "Depois de criar o canal, conclua esta tarefa para liberar a etapa do vídeo no Onerundred.",
      ].join("\n"),
      originBoardId: list.boardId,
      listId: list.id,
      position: (last._max.position ?? -1) + 1,
      priority: 1,
      scheduledFor: todayKey(),
    },
    select: { id: true },
  });
  await tx.agentStep.create({
    data: { jobId: o.id, position: 0, title, boardId: list.boardId, listId: list.id, cardId: card.id },
  });
  o.channelTask = { boardId: list.boardId, cardId: card.id, boardName: list.board.name, listName: list.name };
  return {
    message: "Aguardando a criação do canal em " + list.board.name + " → " + list.name + ".",
    newTaskId: card.id,
  };
}
