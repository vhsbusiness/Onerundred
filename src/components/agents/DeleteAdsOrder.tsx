"use client";

import { useState } from "react";
import { Trash2 } from "lucide-react";
import { askConfirm, notify } from "@/components/ui/ConfirmProvider";
import { ADS_ENDPOINT, type AdsView } from "@/lib/ads-types";
import { http } from "@/lib/client";

type Props = { cardId: string; title: string; onDeleted: () => void };

export function DeleteAdsOrder({ cardId, title, onDeleted }: Props) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function remove() {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const { order, version, status } = await http.get<AdsView>(ADS_ENDPOINT + "?cardId=" + encodeURIComponent(cardId));
      if (order.campaign) throw new Error("Uma campanha já usa este domínio. A reserva foi mantida.");
      if (status === "adsBusy") throw new Error("Aguarde a operação em andamento terminar para excluir.");
      if (!await askConfirm({
        title: "Excluir tarefa e liberar domínio?",
        message: title + "\n\nA ordem e o vídeo salvo no app serão excluídos. A tarefa pendente do canal será arquivada. " +
          (order.domainZone || order.domain) + " volta ao estoque com o bloqueio atual preservado. " +
          "As páginas e os registros DNS já criados serão mantidos. Esta ação é permanente.",
        danger: true, confirmLabel: "Excluir e liberar domínio",
      })) return;
      const result = await http.post<{ zone: string; available: boolean }>(ADS_ENDPOINT, {
        action: "deleteOrder", cardId, version, confirmed: true,
      });
      notify(result.zone + (result.available ? " voltou à lista de domínios disponíveis." : " foi liberado e continua bloqueado."));
      onDeleted();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Não foi possível excluir a tarefa.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="flex flex-wrap items-center gap-2">
      <button type="button" className="btn btn-ghost min-h-10 gap-2 text-red" aria-label={"Excluir tarefa " + title}
        title="Excluir tarefa e liberar domínio" disabled={busy} onClick={() => void remove()}>
        <Trash2 size={16} aria-hidden />
        <span className="hidden sm:inline">Excluir</span>
      </button>
      {error && <small className="max-w-48 text-xs text-red" role="alert">{error}</small>}
    </div>
  );
}
