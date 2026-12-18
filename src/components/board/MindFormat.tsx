"use client";

import { useState, type ReactNode } from "react";
import { Bot, Bold, Eraser, ExternalLink, Link2, Lock, LockOpen, Trash2, Network, Copy, Scaling, ListTree } from "lucide-react";
import type { MindNodeDTO } from "@/lib/types";
import { textBlockSize } from "@/lib/mind-size";
import { isMindRoot } from "@/lib/mind-root";
import { MindColors, type ColorHandler } from "./MindColors";

export function MindFormat({ node, change, remove, copy, busy, preview, commit, count = 1, mixed = [], imageOnly = false, drawingOnly = false, structure, organize, sendToAgent }: {
  node: MindNodeDTO;
  structure?: ReactNode;
  sendToAgent?: () => void;
  organize?: () => void;
  change: (patch: Partial<MindNodeDTO>) => void;
  remove: () => void;
  copy: () => void;
  busy: boolean;
  preview: ColorHandler;
  commit: ColorHandler;
  count?: number;
  mixed?: (keyof MindNodeDTO)[];
  imageOnly?: boolean;
  drawingOnly?: boolean;
}) {
  const [editingLink, setEditingLink] = useState(false);
  const [editingSize, setEditingSize] = useState(false);
  const [link, setLink] = useState("");
  const [size, setSize] = useState<string | null>(null);
  const root = count === 1 && isMindRoot(node);
  function saveSize() {
    if (size === null) return;
    const value = Number(size);
    if (Number.isInteger(value) && value >= 8 && value <= 72) change({ fontSize: value });
    setSize(null);
  }
  return <div className="mind-tools mind-format" aria-label={count > 1 ? "Formatação da seleção" : "Formatação do ramo"} role="group" onMouseDown={event => { if ((event.target as Element).closest("button")) event.preventDefault(); }}>
    {count > 1 && <span className="mind-selection-count">{count} selecionados</span>}
    {!imageOnly && !drawingOnly && <>
      <select aria-label="Forma do ramo" value={mixed.includes("shape") ? "mixed" : node.shape} onChange={e => change({ shape: e.target.value })}>
        {mixed.includes("shape") && <option value="mixed" disabled>Formas variadas</option>}
        <option value="plain">Sem moldura</option><option value="rounded">Cartão</option>
        <option value="pill">Cápsula</option><option value="rectangle">Retângulo</option>
      </select>
      {root && <button className="mind-tool mind-auto" aria-label="Organizar ramos automaticamente" title="Auto: organiza os ramos ao criar, editar ou remover ideias" aria-pressed={node.autoLayout} disabled={busy} onClick={() => change({ autoLayout: !node.autoLayout })}>
        <Network size={15} /><span className="mind-switch" />Auto
      </button>}
      {root && organize && <button className="mind-tool" aria-label="Organizar agora" title="Reorganizar esta árvore uma vez" disabled={busy} onClick={organize}><ListTree size={16} /></button>}
      {sendToAgent && <button type="button" className="mind-tool gap-1 text-xs" title="Enviar ramo para Agentes" aria-label="Enviar ramo para Agentes" disabled={busy} onClick={sendToAgent}><Bot size={16} />Agentes</button>}
      <MindColors node={node} preview={preview} commit={commit} />
      <button className="mind-tool" title="Negrito" aria-label="Negrito" aria-pressed={mixed.includes("bold") ? "mixed" : node.bold} onClick={() => change({ bold: mixed.includes("bold") || !node.bold })}><Bold size={16} /></button>
      <input className="mind-font-size" aria-label="Tamanho do texto" title="Tamanho do texto (8 a 72 px)" type="number" min={8} max={72}
        placeholder="—" value={size ?? (mixed.includes("fontSize") ? "" : node.fontSize)}
        onChange={e => setSize(e.target.value)} onBlur={saveSize} onKeyDown={e => { if (e.key === "Enter") { e.preventDefault(); e.currentTarget.blur(); } }} />
      <button className="mind-tool" title="Tamanho do bloco" aria-label="Tamanho do bloco" aria-expanded={editingSize} onClick={() => setEditingSize(!editingSize)}><Scaling size={15} /></button>
      <button className="mind-tool" title="Editar link" aria-label="Editar link" aria-expanded={editingLink} onClick={() => { setLink(mixed.includes("link") ? "" : node.link); setEditingLink(!editingLink); }}><Link2 size={16} /></button>
      {count === 1 && node.link && <a className="mind-tool" title="Abrir link" aria-label="Abrir link" href={node.link} target="_blank" rel="noopener noreferrer"><ExternalLink size={15} /></a>}
    </>}
    {drawingOnly && <>
      <span className="px-2 text-xs">{count === 1 ? "Desenho" : "Desenhos"}</span>
      {root && organize && <button className="mind-tool" aria-label="Organizar agora" title="Reorganizar esta árvore uma vez" disabled={busy} onClick={organize}><ListTree size={16} /></button>}
      <MindColors node={node} fields={["color"]} colorLabel="Cor do traço" preview={preview} commit={commit} />
      <select aria-label="Espessura do traço" value={mixed.includes("strokeWidth") ? "mixed" : node.strokeWidth} onChange={e => change({ strokeWidth: Number(e.target.value) })}>
        {mixed.includes("strokeWidth") && <option value="mixed" disabled>Várias</option>}
        {[1, 2, 3, 5, 8, 12].map(value => <option key={value} value={value}>{value} px</option>)}
      </select>
    </>}
    {imageOnly && count === 1 && <>
      <span className="px-2 text-xs">Imagem</span>
      <button className="mind-tool" aria-label="Diminuir imagem" disabled={node.imageWidth <= 48 || node.imageHeight <= 48} onClick={() => change({ imageWidth: Math.max(24, Math.round(node.imageWidth * .8)), imageHeight: Math.max(24, Math.round(node.imageHeight * .8)) })}>−</button>
      <button className="mind-tool" aria-label="Aumentar imagem" disabled={Math.max(node.imageWidth, node.imageHeight) >= 640} onClick={() => change({ imageWidth: Math.round(node.imageWidth * 1.25), imageHeight: Math.round(node.imageHeight * 1.25) })}>+</button>
    </>}
    <button className="mind-tool" title="Fixar posição" aria-label="Fixar posição" aria-pressed={mixed.includes("locked") ? "mixed" : node.locked} onClick={() => change({ locked: mixed.includes("locked") || !node.locked })}>{node.locked ? <Lock size={15} /> : <LockOpen size={15} />}</button>
    {!imageOnly && !drawingOnly && <button className="mind-tool" title="Limpar estilo" aria-label="Limpar estilo" onClick={() => change({ bold: false, textColor: "", highlight: "", shape: "plain", fontSize: 14 })}><Eraser size={15} /></button>}
    <button className="mind-tool" title="Copiar seleção (Ctrl+C / ⌘C)" aria-label="Copiar seleção" onPointerDown={e => e.preventDefault()} onClick={copy}><Copy size={15} /></button>
    <button className="mind-tool" disabled={busy} title={count > 1 ? "Excluir seleção" : "Excluir ramo"} aria-label={count > 1 ? "Excluir seleção" : "Excluir ramo"} onClick={remove}><Trash2 size={15} /></button>
    {structure}
    {editingSize && !imageOnly && !drawingOnly && <div className="mind-size-controls" role="group" aria-label="Dimensões do bloco">
      <span>Bloco de texto</span>
      <button className="mind-tool" disabled={busy} aria-label="Diminuir bloco" onClick={() => { const size = textBlockSize(node); change({ textWidth: Math.max(72, Math.round(size.width * .8)), textHeight: Math.max(24, Math.round(size.height * .8)) }); }}>−</button>
      <button className="mind-tool" disabled={busy} aria-label="Aumentar bloco" onClick={() => { const size = textBlockSize(node); change({ textWidth: Math.min(1200, Math.round(size.width * 1.25)), textHeight: Math.min(1200, Math.round(size.height * 1.25)) }); }}>+</button>
      <button className="mind-tool" disabled={busy} onClick={() => change({ textWidth: null, textHeight: null })}>Tamanho automático</button>
    </div>}
    {editingLink && <form className="flex w-full gap-1 border-t border-line pt-1" onSubmit={e => { e.preventDefault(); change({ link: link.trim() }); setEditingLink(false); }}>
      <input className="input min-w-0 flex-1" aria-label="Endereço do link" autoFocus type="url" pattern="https?://.+" maxLength={2048} placeholder="https://" value={link} onChange={e => setLink(e.target.value)} />
      <button className="mind-tool">Salvar link</button>
      <button type="button" className="mind-tool" onClick={() => { change({ link: "" }); setEditingLink(false); }}>Remover</button>
    </form>}
  </div>;
}
