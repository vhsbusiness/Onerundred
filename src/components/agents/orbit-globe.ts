/** Malha esférica com pequenos desvios na latitude, para formar faixas de luz. */
function mesh(rows: number) {
  const points = [];
  for (let i = 1; i < rows; i++) {
    const latitude = Math.PI * (i / rows - 0.5);
    const radius = Math.cos(latitude);
    const columns = Math.round(rows * 2 * radius);
    for (let j = 0; j < columns; j++) {
      const a = Math.PI * 2 * j / columns;
      const b = latitude + radius * (0.18 * Math.sin(a * 3 + latitude * 4) + 0.06 * Math.cos(a * 4 - latitude * 3));
      points.push([Math.cos(b) * Math.cos(a), Math.sin(b), Math.cos(b) * Math.sin(a)]);
    }
  }
  return points;
}

/** A textura gira na superfície. A luz, fixa no espaço, permanece nas bordas. */
export function globeRenderer(canvas: HTMLCanvasElement, radius: number) {
  const ctx = canvas.getContext("2d");
  if (!ctx) return () => {};
  const points = mesh(Math.round(Math.max(36, Math.min(72, radius * 0.57))));
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const diameter = Math.round(2 * radius * dpr);
  canvas.width = canvas.height = diameter;
  ctx.setTransform(dpr, 0, 0, dpr, diameter / 2, diameter / 2);
  const tint = ctx.createLinearGradient(-radius * 0.85, -radius * 0.45, radius * 0.85, radius * 0.45);
  const style = getComputedStyle(canvas);
  for (const [offset, name] of [
    [0, "ice"], [0.18, "blue"], [0.45, "light"], [0.73, "violet"], [0.87, "pink"], [1, "sun"],
  ] as const) {
    tint.addColorStop(offset, style.getPropertyValue("--orbit-" + name).trim());
  }
  ctx.fillStyle = tint;
  const cosTilt = Math.cos(0.65), sinTilt = Math.sin(0.65);
  return (angle: number) => {
    ctx.clearRect(-radius, -radius, 2 * radius, 2 * radius);
    const cos = Math.cos(angle), sin = Math.sin(angle);
    for (const [x, y, z] of points) {
      const depth = z * cos - x * sin;
      if (depth < 0) continue;
      const x1 = x * cos + z * sin;
      const px = radius * (x1 * cosTilt - y * sinTilt);
      const py = radius * (x1 * sinTilt + y * cosTilt);
      const rim = 1 - depth;
      const size = Math.max(1.15, radius / 64) * (0.77 + rim * 0.4);
      ctx.globalAlpha = 0.07 + 0.93 * rim * (2 - rim);
      ctx.fillRect(px - size / 2, py - size / 2, size, size);
    }
  };
}
