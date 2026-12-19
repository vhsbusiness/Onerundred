/* eslint-disable @typescript-eslint/no-require-imports -- testes do conector local */
const {test}=require("node:test");
const assert=require("node:assert/strict");
const {visualClick, locate}=require("./adspower-visual.cjs");
const request={scope:"goals",kind:"button",labels:["Criar ação de conversão"]};
const rect={x:220,y:120,w:200,h:40,text:"+ Criar ação de conversão",confidence:.94};
const frame={width:600,height:400};
function mock({hits=[rect],denied=false,changed=false,failed=false}={}) {
  const log=[];
  const png=Buffer.alloc(64);
  png.write("89504e470d0a1a0a","hex");
  png.writeUInt32BE(1200,16);
  png.writeUInt32BE(800,20);
  let checks=0;
  const command=async(name,args)=>{
    log.push({name,args});
    if(name==="Page.captureScreenshot") return {data:png.toString("base64")};
    if(failed && args.type==="mousePressed") throw Error("ack");
    return {};
  };
  const ui={eval:async(fn,input,point)=>{
    if(denied)return false;
    if(!point)return frame;
    checks++;
    return !(checks>1 && changed);
  }};
  return {log,run:async(q=request)=>visualClick(ui,command,q,async()=>hits)};
}
test("visão local usa escala da aba, lê a imagem e clica só uma vez",async()=>{
  const f=mock();
  assert.equal(await f.run(),true);
  assert.deepEqual(f.log.map(l=>l.args.type||l.name),["Page.captureScreenshot","mouseMoved","mousePressed","mouseReleased"]);
  assert.equal(f.log[2].args.x,160);
  assert.equal(f.log[2].args.y,70);
});
test("quando o leitor não encontra texto, usa posição confirmada pelo controle da aba", async()=>{
  const f=mock({hits:[]});
  assert.equal(await f.run({...request,anchor:{x:72,y:44}}),true);
  assert.equal(f.log[2].args.x,72);
  assert.equal(f.log[2].args.y,44);
});
test("leitura rápida com confiança de 0,5 depende do texto confirmado embaixo do ponto", async()=>{
  const hits=[{...rect,confidence:.5}];
  assert.equal(await mock({hits}).run(),true);
  assert.equal(await mock({hits,changed:true}).run(),false);
});

test("controle ausente, incerto, repetido, fora da tela ou movido não recebe clique",async()=>{
  for(const o of [{hits:[]},{hits:[rect,{...rect,x:1}]},{hits:[{...rect,confidence:.2}]},{hits:[{...rect,y:-1}]},{changed:true},{denied:true}]){
    const f=mock(o);
    assert.equal(await f.run(),false);
    assert.ok(!f.log.some(l=>l.args.type==="mousePressed"));
  }
});
test("a visão não pode clicar em publicação, ativação, credenciais ou aceite",async()=>{
  for(const label of ["Publicar","Ativar","Autorizar","Concordar e concluir","Salvar","Excluir","Senha","Comprar"]){
    const f=mock({hits:[{...rect,text:label}]});
    assert.equal(await f.run({...request,labels:[label]}),false);
    assert.equal(f.log.length,0);
  }
});
test("uma resposta perdida nunca é motivo para clicar de novo",async()=>{
  const f=mock({failed:true});
  await assert.rejects(f.run());
  assert.equal(f.log.filter(x=>x.args.type==="mousePressed").length,1);
});
test("escolhe Compra e não Iniciar finalização de compra",()=>{
  assert.deepEqual(locate([{...rect,text:"Iniciar finalização de compra"},{...rect,text:"Compra"}],["Compra"],1200,800,frame),{x:160,y:70});
});
