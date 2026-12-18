// Apenas servidor. A análise é local e não envia imagens para provedores externos.
import sharp from "sharp";
import { photo } from "./agent-offer";

type RGB = [number, number, number];
type Sample = { color: RGB; texture: number; contrast: number; presence: number };
type Image = { id: string; data: string };

function distance(a: RGB, b: RGB) {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) / (255 * Math.sqrt(3));
}

function lightness([r, g, b]: RGB) {
  return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
}

async function sample(data: string): Promise<Sample> {
  // O mesmo limite de 700 KiB, assinatura e base64 canônico do envio ao Easefy.
  const file = photo(data);
  const input = sharp(Buffer.from(await file.arrayBuffer()), {
    limitInputPixels: 16_000_000, failOn: "warning", ignoreIcc: true, sequentialRead: true,
  });
  const meta = await input.metadata();
  if (file.type !== "image/" + meta.format || (meta.pages ?? 1) !== 1 || Math.max(meta.width, meta.height) > 8192) {
    throw new Error("Formato ou dimensões incompatíveis.");
  }
  const { data: rgba, info: { width, height } } = await input.autoOrient()
    .resize(96, 96, { fit: "inside", withoutEnlargement: true })
    .toColourspace("srgb").ensureAlpha().raw().timeout({ seconds: 3 })
    .toBuffer({ resolveWithObject: true });

  // As cores frequentes no perímetro estimam o fundo. Transparência não é preto.
  const pixels: (RGB | null)[] = [];
  const border = new Map<number, { color: RGB; count: number }>();
  let visible = 0, perimeter = 0;
  for (let i = 0; i < width * height; i++) {
    const edge = i < width || i >= width * (height - 1) || i % width === 0 || i % width === width - 1;
    if (edge) perimeter++;
    if (rgba[i * 4 + 3] < 96) { pixels.push(null); continue; }
    const color: RGB = [rgba[i * 4], rgba[i * 4 + 1], rgba[i * 4 + 2]];
    pixels.push(color);
    visible++;
    if (edge) {
      const key = (color[0] >> 5) * 64 + (color[1] >> 5) * 8 + (color[2] >> 5);
      const bin = border.get(key) ?? { color: [0, 0, 0], count: 0 };
      bin.count++;
      for (let c = 0; c < 3; c++) bin.color[c] += (color[c] - bin.color[c]) / bin.count;
      border.set(key, bin);
    }
  }
  if (!visible) throw new Error("Nenhum pixel visível.");
  const backgrounds = [...border.values()].filter(bin => bin.count >= perimeter * 0.15);
  const subject = pixels.map(p => p && backgrounds.some(b => distance(p, b.color) < 0.06) ? null : p);
  // Fundo indistinguível da peça ou foto em close. Nessas fotos o centro tem mais peso.
  const mask = subject.filter(Boolean).length >= visible * 0.01 ? subject : pixels;
  const color: RGB = [0, 0, 0];
  let total = 0, texture = 0, neighbors = 0;
  for (let i = 0; i < mask.length; i++) {
    const pixel = mask[i];
    if (!pixel) continue;
    const x = (2 * (i % width) + 1) / width - 1;
    const y = (2 * Math.floor(i / width) + 1) / height - 1;
    const weight = (1 - x * x) * (1 - y * y);
    total += weight;
    for (let c = 0; c < 3; c++) color[c] += pixel[c] * weight;
    // Comparar só vizinhos dentro da peça evita confundir seu contorno com textura.
    for (const adjacent of [i % width ? mask[i - 1] : null, mask[i - width]]) {
      if (!adjacent) continue;
      texture += weight * Math.min(1, distance(pixel, adjacent) * 5);
      neighbors += weight;
    }
  }
  for (let c = 0; c < 3; c++) color[c] /= total;
  const contrast = backgrounds.length && mask === subject
    ? Math.min(...backgrounds.map(b => distance(color, b.color))) : 0.5;
  return { color, texture: texture / (neighbors || 1), contrast, presence: Math.min(1, 4 * total / pixels.length) };
}

// Fixado o destaque no centro (centro esquerdo se par), restam no máximo 8! ordens.
// A raiz quadrada recompensa separar dois tons próximos mais que ampliar um contraste já alto.
function arrange(samples: Sample[], hero: number) {
  const count = samples.length;
  const middle = Math.floor((count - 1) / 2);
  const separation = samples.map(a => samples.map(b =>
    Math.sqrt(0.65 * distance(a.color, b.color) + 0.35 * Math.abs(lightness(a.color) - lightness(b.color))),
  ));
  const path: number[] = [];
  let best: number[] = [], maximum = -1;
  function visit(score: number) {
    if (path.length === count) {
      if (score > maximum + 1e-9) { maximum = score; best = path.slice(); }
      return;
    }
    for (let i = 0; i < count; i++) {
      if ((i === hero) !== (path.length === middle) || path.includes(i)) continue;
      const extra = path.length ? separation[path[path.length - 1]][i] : 0;
      path.push(i);
      visit(score + extra);
      path.pop();
    }
  }
  visit(0);
  return best;
}

export async function recommendColors(images: Image[]): Promise<{ order: string[]; avatar: string; detail: string }> {
  if (!Array.isArray(images) || images.length < 1 || images.length > 9) {
    throw new Error("Selecione de 1 a 9 fotos do produto.");
  }
  const ids = new Set<string>();
  for (const image of images) {
    if (typeof image?.id !== "string" || image.id.length > 100 || !image.id || image.id.trim() !== image.id || ids.has(image.id)) {
      throw new Error("Verifique se as fotos têm identificadores válidos e únicos.");
    }
    ids.add(image.id);
  }
  const samples: Sample[] = [];
  try {
    // Uma decodificação por vez para limitar o pico de memória do servidor.
    for (const image of images) samples.push(await sample(image.data));
  } catch {
    throw new Error("Foto inválida ou sem pixels visíveis. Use JPEG, PNG ou WebP de até 16 MP e 8192 px por lado.");
  }

  const scores = samples.map(({ color, presence, contrast, texture }) => {
    const chroma = (Math.max(...color) - Math.min(...color)) / 255;
    const distinct = samples.reduce((sum, s) => sum + distance(s.color, color), 0) / samples.length;
    const midtones = 1 - Math.abs(2 * lightness(color) - 1);
    const hero = 0.45 * chroma + 0.25 * distinct + 0.2 * contrast + 0.1 * presence;
    // Avatar favorece uma peça legível e marcante, detalhe valoriza a trama e a exposição.
    const avatar = 0.5 * hero + 0.2 * midtones + 0.15 * presence + 0.15 * contrast;
    const detail = 0.65 * texture + 0.2 * midtones + 0.15 * presence;
    return { hero, avatar, detail };
  });
  const pick = (values: number[]) => values.indexOf(Math.max(...values));
  const hero = pick(scores.map(s => s.hero));
  const avatar = pick(scores.map(s => s.avatar));
  const detail = pick(scores.map((s, i) => s.detail - (i === avatar ? 0.05 : 0)));
  return { order: arrange(samples, hero).map(i => images[i].id), avatar: images[avatar].id, detail: images[detail].id };
}
