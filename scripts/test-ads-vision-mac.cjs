/* eslint-disable @typescript-eslint/no-require-imports -- Teste Node do leitor nativo do macOS. */
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const { mkdtempSync, rmSync } = require("node:fs");
const { tmpdir } = require("node:os");
const { join } = require("node:path");
const sharp = require("sharp");

test("Vision localiza botões em português em pixels a partir do canto superior esquerdo", {
  skip: process.platform !== "darwin" && "Requer o macOS com as ferramentas de linha de comando do Xcode",
}, async t => {
  const tmp = mkdtempSync(join(tmpdir(), "onerundred-vision-"));
  t.after(() => rmSync(tmp, { recursive: true, force: true }));
  const reader = join(tmp, "adspower-vision");
  const build = spawnSync("/usr/bin/xcrun", ["swiftc", "-O", join(__dirname, "adspower-vision.swift"), "-o", reader],
    { timeout: 120_000, encoding: "utf8" });
  assert.equal(build.status, 0, build.stderr);
  const read = input => spawnSync(reader, [], { input, timeout: 5_000, encoding: "utf8" });
  const png = await sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="1000" height="460">
    <rect width="1000" height="460" fill="white"/>
    <text x="50" y="80" font-family="Arial" font-size="34">Visualização de página</text>
    <rect x="550" y="310" width="390" height="90" fill="#1967d2"/>
    <text x="585" y="367" font-family="Arial" font-size="34" fill="white">Salvar e continuar</text>
  </svg>`)).png().toBuffer();
  const start = performance.now();
  const result = read(png);
  t.diagnostic(`Leitura de 1000 × 460 em ${Math.round(performance.now() - start)} ms`);
  assert.equal(result.status, 0, result.stderr);
  const boxes = JSON.parse(result.stdout);
  const normalized = s => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/\s*-\s*/g, "-").toLowerCase();
  for (const [title, minX, maxX, minY, maxY] of [
    ["Visualização de página", 50, 480, 35, 95], ["Salvar e continuar", 550, 940, 310, 400],
  ]) {
    const box = boxes.find(item => normalized(item.text) === normalized(title));
    assert.ok(box, title);
    assert.ok(box.confidence > 0 && box.confidence <= 1);
    assert.ok(box.w > 150 && box.h > 10);
    const cx = box.x + box.w / 2, cy = box.y + box.h / 2;
    assert.ok(cx >= minX && cx <= maxX && cy >= minY && cy <= maxY);
  }
  await t.test("rótulos de botões em 14 e 16 px na aba de 1600 × 850", async () => {
    const titles = ["Onerundred - Compra", "Visualização de página", "Salvar e continuar", "Criar ação de conversão"];
    for (const size of [14, 16]) {
      const labels = titles.map((title, i) =>
        `<text x="550" y="${190 + i * 140}" font-family="Arial" font-size="${size}">${title}</text>`).join("");
      const page = await sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="1600" height="850">
        <rect width="1600" height="850" fill="white"/>${labels}</svg>`)).png().toBuffer();
      const time = performance.now();
      const result = read(page);
      t.diagnostic(`Leitura em ${size} px em ${Math.round(performance.now() - time)} ms`);
      assert.equal(result.status, 0);
      const items = JSON.parse(result.stdout);
      for (const [i, title] of titles.entries()) {
        const item = items.find(el => normalized(el.text) === normalized(title));
        assert.ok(item, title);
        assert.ok(item.x >= 535 && item.x <= 565 && Math.abs(item.y - (190 + i * 140)) <= 22);
      }
    }
  });
  await t.test("o leitor e o conector confirmam a mesma posição na aba e acionam um botão, sem usar o mouse do Mac", async () => {
    const { runInNewContext } = require("node:vm");
    const { copyFileSync } = require("node:fs");
    const visual = join(tmp,"adspower-visual.cjs");
    copyFileSync(join(__dirname,"adspower-visual.cjs"),visual);
    const { visualClick } = require(visual);
    const target="Visualização de página";
    const link={
      innerText:target,closest:selector=>selector.startsWith("button,a,") ? link : null,
      getAttribute:()=>null,querySelectorAll:()=>[],
    };
    const context={
      URL,location:new URL("https://ads.google.com/aw/conversions/setup?ocid=54"),
      window:{innerWidth:1000,innerHeight:460},
      document:{querySelector:()=>null,elementFromPoint:(x,y)=>x>=50&&x<=480&&y>=35&&y<=95 ? link:null}
    };
    const log=[];
    const ui={
      eval:(fn,...args)=>runInNewContext("("+fn.toString()+")(...args)",{...context,args}),
      onVisualAction:mode=>log.push(mode),
    };
    const command=async(method,p)=>{
      if(method==="Page.captureScreenshot")return {data:png.toString("base64")};
      assert.equal(method,"Input.dispatchMouseEvent");
      log.push(p.type);
      return {};
    };
    const request={scope:"goals",kind:"choice",labels:[target]};
    assert.equal(await visualClick(ui,command,request),true);
    assert.deepEqual(log,["mouseMoved","mousePressed","mouseReleased","vision"]);
    link.innerText="Outra ação";
    assert.equal(await visualClick(ui,command,request),false);
    link.innerText=target;
    link.getAttribute=key=>key==="href"?"/aw/conversions?ocid=22":null;
    assert.equal(await visualClick(ui,command,request),false);
    assert.equal(log.length,4);
  });
  await t.test("recusa imagens incompletas, inválidas, acima de 12 MiB ou acima de 20 MP", async () => {
    const large = await sharp({ create: { width: 5000, height: 4001, channels: 3, background: "white" } }).png().toBuffer();
    for (const input of [Buffer.alloc(0), Buffer.from("entrada inválida"), png.subarray(0, -24),
      Buffer.concat([png, Buffer.alloc(12 * 1024 * 1024)]), large]) {
      const invalid = read(input);
      assert.equal(invalid.signal, null);
      assert.ok(invalid.status > 0);
      assert.equal(invalid.stdout, "");
      assert.equal(invalid.stderr, "");
    }
  });
});
