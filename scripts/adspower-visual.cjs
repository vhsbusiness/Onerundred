"use strict";
/* eslint-disable @typescript-eslint/no-require-imports -- conector instalado sem dependências */
const {execFile}=require("node:child_process");
const path=require("node:path");
/* eslint-enable @typescript-eslint/no-require-imports */
const normalize = text => text.normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase()
  .replace(/^[+\s•]+/,"").replace(/[\u2012-\u2015]/g,"-").replace(/\s+/g," ").trim();
const goals = new Set([
  "Metas","Resumo","Conversões","Ver todas as ações de conversão","Criar ação de conversão",
  "Onerundred - Compra","Onerundred - Visualização de página","Ver tudo","Ver todas as categorias",
  "Compra","Visualização de página","Criar conversão","Manualmente com código","Manualmente usando código",
  "Configurações de conversão","Otimização de ações","Configuração da tag","Usar o Google Tag Manager",
  "Usar o Gerenciador de tags do Google","Editar fontes de dados",
].map(normalize));
const campaign = new Set([
  "Campanhas","Vendas","Geração de demanda","Geração de demanda (Demand Gen)","Quero escolher",
  "Selecionar canais manualmente","Anúncio em vídeo","Anúncio de vídeo","Avançar","Continuar","Próxima","Próximo",
  "Vídeos","Adicionar vídeo","Adicionar vídeos","Selecionar vídeos","Logotipos","Adicionar logotipo","Adicionar logotipos","Logotipo",
  ...["Título","Título longo","Descrição"].flatMap(s=>[s,"Adicionar "+s,"Adicionar outro "+s,"Adicionar outra "+s]),
].map(normalize));

function readImage(bytes) {
  return new Promise(resolve=>{
    const child=execFile(path.join(__dirname,"adspower-vision"),[],{
      encoding:"utf8",maxBuffer:512*1024,timeout:6500,env:{PATH:"/usr/bin:/bin"},
    },(err,stdout)=>{
      if(err) return resolve(null);
      try { resolve(JSON.parse(stdout)); } catch {resolve([]);}
    });
    child.stdin.on("error",()=>{});
    child.stdin.end(bytes);
  });
}
function locate(lines,labels,width,height,frame) {
  if (!Array.isArray(lines) || lines.length>4096 || !width || !height || width*height>20000000 ||
      !frame.width || !frame.height || Math.abs(width/frame.width - height/frame.height)>.03) return null;
  const names=labels.map(normalize);
  const matches=lines.filter(r=>r && typeof r.text==="string" && names.includes(normalize(r.text)));
  if (matches.length!==1) return null;
  const {x,y,w,h,confidence}=matches[0];
  if(![x,y,w,h,confidence].every(Number.isFinite) || confidence<.5 || confidence>1 || x<0 || y<0 ||
     w<4 || h<4 || x+w>width || y+h>height) return null;
  return {x:(x+w/2)*frame.width/width,y:(y+h/2)*frame.height/height};
}

// Executado pela guarda de origem, conta e aba do conector. Nunca retorna textos da tela.
function verifyPoint(request,point,frame) {
  if (location.origin!=="https://ads.google.com" || !location.pathname.startsWith("/aw/") ||
      document.querySelector('input[type="password"],input[autocomplete="one-time-code"]') ||
      /\/(?:signin|billing|payments|auth|scripts)(?:\/|$)/i.test(location.pathname)) return false;
  const size={width:window.innerWidth,height:window.innerHeight};
  if (!point) return size;
  if (frame.width!==size.width || frame.height!==size.height) return false;
  const el=document.elementFromPoint(point.x,point.y);
  if(!el || el.closest('[disabled],[aria-disabled="true"],[aria-hidden="true"],[inert],input[type="password"]')) return false;
  let control=el.closest('button,a,[role="link"],[role="button"],[role="menuitem"],[role="option"],[role="tab"],[role="radio"],material-button,material-fab,material-radio,material-list-item,material-expansionpanel-header,[tabindex]');
  if(!control && window.getComputedStyle(el).cursor==="pointer" && !el.closest("input,textarea,form,[contenteditable=true]")) control=el;
  if(!control || control.disabled || control.closest('[role="alertdialog"]')) return false;
  const href=control.getAttribute("href");
  if(href) {
    const target=new URL(href,location.href);
    const account=target.searchParams.getAll("ocid");
    if(target.origin!==location.origin || !target.pathname.startsWith("/aw/") ||
       (account.length && (account.length!==1 || account[0]!==new URL(location.href).searchParams.get("ocid"))))return false;
  }
  const norm=s=>(s||"").normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase().replace(/\s+/g," ")
    .trim().replace(/^(?:add\s*|\+\s*|expand_more\s*|radio_button_(?:un)?checked\s*)/,"").replace(/\s*expand_(?:more|less)$/,"");
  const texts=[control.getAttribute("aria-label"),control.getAttribute("title"),control.innerText,el.innerText];
  const target=request.labels.map(norm);
  const blocked=/\b(?:ativar|autorizar|concordar|salvar|publicar|enviar|excluir|aceitar|pagamento|senha|comprar|confirmar)\b/;
  if (texts.some(t=>blocked.test(norm(t)))) return false;
  const dialog=control.closest('[role="dialog"],material-dialog,dialog[open]');
  if(dialog && /verifi(?:que|car) sua identidade|autorizar|aceitar os termos|politicas do google/i.test(norm(dialog.innerText))) return false;
  return texts.some(t=>target.includes(norm(t))) ||
    [...el.querySelectorAll("span,div,p,strong")].some(n=>target.includes(norm(n.innerText)));
}
async function visualClick(ui,command,request,read=readImage) {
  const {scope,kind,labels}=request;
  const allow=scope==="goals"?goals:scope==="campaign"?campaign:null;
  if (!allow || !["button","choice","link"].includes(kind) || !Array.isArray(labels) || !labels.length ||
      !labels.every(s=>typeof s==="string" && allow.has(normalize(s)))) return false;
  const query={scope,kind,labels};
  const frame=await ui.eval(verifyPoint,query);
  if (!frame) return false;
  let bytes;
  try {
    let point;
    let mode = "layout";
    if (!ui.visionUnavailable) {
      const reply=await command("Page.captureScreenshot",{format:"png",fromSurface:true,captureBeyondViewport:false},3000).catch(()=>null);
      if(reply?.data && reply.data.length<=16*1024*1024) {
        bytes=Buffer.from(reply.data,"base64");
        if(bytes.length>=24 && bytes.toString("hex",0,8)==="89504e470d0a1a0a") {
          const items=await read(bytes);
          if (items===null) ui.visionUnavailable=true;
          point=locate(items,labels,bytes.readUInt32BE(16),bytes.readUInt32BE(20),frame);
          if (point) mode="vision";
          else if (Array.isArray(items) && items.some(r=>typeof r?.text==="string" && labels.map(normalize).includes(normalize(r.text)))) return false;
        }
      } else ui.visionUnavailable=true;
    }
    if (!point && request.anchor) {
      const { x,y }=request.anchor;
      if(Number.isFinite(x) && Number.isFinite(y) && x>0 && x<frame.width && y>0 && y<frame.height) point={x,y};
    }
    if (!point || !await ui.eval(verifyPoint,query,point,frame)) return false;
    await command("Input.dispatchMouseEvent",{type:"mouseMoved",...point});
    if(!await ui.eval(verifyPoint,query,point,frame))return false;
    const click={...point,button:"left",clickCount:1};
    // Depois do primeiro pressionamento nunca tente um segundo clique, nem em caso de timeout.
    try {
      await command("Input.dispatchMouseEvent",{type:"mousePressed",...click,buttons:1});
    } finally {
      await command("Input.dispatchMouseEvent",{type:"mouseReleased",...click,buttons:0});
    }
    ui.onVisualAction?.(mode);
    return true;
  } finally {
    bytes?.fill(0);
  }
}
module.exports={visualClick,locate};
