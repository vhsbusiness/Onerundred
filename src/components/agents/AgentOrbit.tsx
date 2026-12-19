"use client";

import { useEffect, useId, useRef } from "react";
import { Megaphone, Palette, ShoppingBag, Sparkle } from "lucide-react";
import { globeRenderer } from "./orbit-globe";
import "./AgentOrbit.css";

type Props = {
  working: { offers: boolean; colors: boolean; ads: boolean };
  onSelect: () => void;
  onSelectColors: () => void;
  onSelectAds: () => void;
};

export default function AgentOrbit({ working, onSelect, onSelectColors, onSelectAds }: Props) {
  const active = working.offers || working.colors || working.ads;
  const id = useId();
  const scene = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const agent = useRef<HTMLButtonElement>(null);
  const link = useRef<SVGPathElement>(null);
  const colors = useRef<HTMLButtonElement>(null);
  const colorLink = useRef<SVGPathElement>(null);
  const ads = useRef<HTMLButtonElement>(null);
  const adsLink = useRef<SVGPathElement>(null);
  const angle = useRef(-0.73);
  const rotate = useRef<(radians: number) => void>(() => {});
  const moved = useRef(false);

  useEffect(() => {
    const root = scene.current!, sphere = canvas.current!;
    const nodes = [
      { button: agent.current!, path: link.current!, offset: 0 },
      { button: colors.current!, path: colorLink.current!, offset: Math.PI * 4 / 3 },
      { button: ads.current!, path: adsLink.current!, offset: Math.PI * 2 / 3 },
    ];
    let rx = 0, ry = 0, radius = 0, width = 0, height = 0;
    let renderGlobe: (angle: number) => void;
    const hover = matchMedia("(hover: hover)");
    const reduced = matchMedia("(prefers-reduced-motion: reduce)");
    let drag: { id: number; x: number; y: number; start: number; center: boolean } | null = null;
    let frame = 0, last = 0;
    let visible = true;

    function paint() {
      if (!width || !height) return;
      const cx = width / 2, cy = height / 2;
      for (const { button, path, offset } of nodes) {
        const a = angle.current + offset;
        const x = Math.cos(a) * rx, y = Math.sin(a) * ry;
        button.style.transform = `translate3d(${x}px,${y}px,0) translate(-50%,-50%)`;
        const length = Math.hypot(x, y) || 1;
        const start = radius * 0.96 / length;
        const bend = Math.min(0.2, (length - radius) / length * 0.34);
        path.setAttribute("d", `M${cx+x*start} ${cy+y*start} Q${cx+x*0.65+y*bend} ${cy+y*0.65-x*bend} ${cx+x} ${cy+y}`);
      }
      renderGlobe(angle.current * 2);
    }

    function resize() {
      width = root.clientWidth;
      height = root.clientHeight;
      if (!width || !height) return;
      // Espaço para o nome em duas linhas no celular.
      const compact = width < 620;
      rx = Math.min(width * 0.365, width / 2 - (compact ? 47 : 86));
      ry = Math.min(height * 0.32, height / 2 - 90);
      radius = Math.max(32, Math.min(148, width * 0.16, height * 0.17, rx - 59, ry - (compact ? 79 : 66)));
      root.style.setProperty("--radius", radius + "px");
      root.style.setProperty("--rx", rx + "px");
      root.style.setProperty("--ry", ry + "px");
      renderGlobe = globeRenderer(sphere, radius);
      paint();
    }

    function animate(time: number) {
      if (time - last > 1000 / 32) {
        if (!drag && !nodes.some(({ button }) => button.matches(hover.matches ? ":hover, :focus-visible" : ":focus-visible"))) {
          angle.current += Math.min(time - last, 60) * 0.000125;
          paint();
        }
        last = time;
      }
      frame = requestAnimationFrame(animate);
    }

    function play() {
      cancelAnimationFrame(frame);
      if (active && !reduced.matches && visible && !document.hidden) frame = requestAnimationFrame(animate);
    }

    function start(e: PointerEvent) {
      if (e.button !== 0 || !e.isPrimary) return;
      moved.current = false;
      const rect = root.getBoundingClientRect();
      const x = e.clientX - rect.left - width / 2, y = e.clientY - rect.top - height / 2;
      const center = Math.hypot(x, y) < radius;
      drag = { id: e.pointerId, x, y, start: angle.current, center };
      const target = nodes.find(({ button }) => button.contains(e.target as Node))?.button ?? root;
      target.setPointerCapture(e.pointerId);
    }

    function move(e: PointerEvent) {
      if (e.pointerId !== drag?.id) return;
      const rect = root.getBoundingClientRect();
      const x = e.clientX - rect.left - width / 2, y = e.clientY - rect.top - height / 2;
      if (!moved.current && Math.hypot(x - drag.x, y - drag.y) < 5) return;
      moved.current = true;
      const delta = drag.center
        ? (x - drag.x + (y - drag.y) * 0.3) / radius
        : Math.atan2(y / ry, x / rx) - Math.atan2(drag.y / ry, drag.x / rx);
      angle.current = drag.start + delta;
      paint();
    }

    function stop(e: PointerEvent) {
      if (drag?.id === e.pointerId) drag = null;
    }

    rotate.current = (radians) => { angle.current += radians; paint(); };
    resize();
    const size = new ResizeObserver(resize);
    size.observe(root);
    const view = new IntersectionObserver(([entry]) => { visible = entry.isIntersecting; play(); });
    view.observe(root);
    root.addEventListener("pointerdown", start);
    root.addEventListener("pointermove", move);
    root.addEventListener("lostpointercapture", stop);
    reduced.addEventListener("change", play);
    document.addEventListener("visibilitychange", play);
    return () => {
      cancelAnimationFrame(frame);
      size.disconnect();
      view.disconnect();
      root.removeEventListener("pointerdown", start);
      root.removeEventListener("pointermove", move);
      root.removeEventListener("lostpointercapture", stop);
      reduced.removeEventListener("change", play);
      document.removeEventListener("visibilitychange", play);
    };
  }, [active]);

  return (
    <div className="agent-orbit-view" role="group" aria-label="Agentes em órbita" onKeyDown={e => {
      if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
      e.preventDefault();
      rotate.current(e.key === "ArrowLeft" ? -Math.PI / 8 : Math.PI / 8);
    }}>
      <div className="agent-orbit-scene" ref={scene} data-working={active}>
        <svg className="agent-orbit-sky" width="100%" height="100%" aria-hidden="true">
          <defs>
            <linearGradient id={id + "-ring"} x1="0%" x2="100%" y1="30%" y2="65%">
              <stop stopColor="var(--orbit-pink)" />
              <stop offset="0.34" stopColor="var(--orbit-violet)" />
              <stop offset="0.7" stopColor="var(--orbit-blue)" />
              <stop offset="1" stopColor="var(--orbit-ice)" />
            </linearGradient>
            <path id={id + "-link"} ref={link} pathLength="1" />
            <path id={id + "-colors"} ref={colorLink} pathLength="1" />
            <path id={id + "-ads"} ref={adsLink} pathLength="1" />
          </defs>
          <g stroke={`url(#${id}-ring)`} strokeLinecap="round" className="agent-orbit-rings">
            <ellipse style={{ rx: "calc(var(--rx) * 1.2)", ry: "calc(var(--ry) * 1.2)" }} strokeDasharray="0.1 7" strokeWidth="1.8" opacity=".55" />
            <ellipse strokeWidth="1.1" opacity=".72" />
            <ellipse style={{ rx: "calc(var(--rx) * .78)", ry: "calc(var(--ry) * .78)" }} opacity=".23" />
          </g>
          {[
            { href: "#" + id + "-link", lit: working.offers, tone: "var(--orbit-sun)" },
            { href: "#" + id + "-colors", lit: working.colors, tone: "var(--orbit-pink)" },
            { href: "#" + id + "-ads", lit: working.ads, tone: "var(--orbit-ice)" },
          ].map(({ href, lit, tone }) => (
            <g key={href} color={lit ? tone : "var(--color-ink-3)"} stroke="currentColor" strokeLinecap="round">
              <use href={href} strokeWidth={lit ? 1.6 : 1} opacity={lit ? 0.8 : 0.42} />
              {lit && (
                <g className="agent-orbit-signal">
                  <use href={href} strokeWidth="3" strokeDasharray="0.1 1" />
                  <use href={href} stroke="var(--orbit-light)" strokeWidth="7" strokeDasharray="0.001 1" />
                </g>
              )}
            </g>
          ))}
        </svg>
        <div className="agent-orbit-halo" aria-hidden="true">
          <div className="agent-orbit-core">
            <canvas ref={canvas} />
            <Sparkle size="23%" strokeWidth={1.35} />
            IA
          </div>
        </div>
        {[
          { name: "Operador de ofertas", ref: agent, icon: ShoppingBag, lit: working.offers, select: onSelect, extra: "" },
          { name: "Subagente de cores", ref: colors, icon: Palette, lit: working.colors, select: onSelectColors, extra: " agent-orbit-colors" },
          { name: "Google Ads", ref: ads, icon: Megaphone, lit: working.ads, select: onSelectAds, extra: " agent-orbit-ads" },
        ].map(({ name, ref, icon: Icon, lit, select, extra }) => (
          <button key={name} type="button" ref={ref} className={"agent-orbit-agent" + extra} data-working={lit}
            title={lit ? "Trabalhando" : "Em espera"} aria-label={name + (lit ? ", Trabalhando" : ", Em espera")}
            aria-keyshortcuts="ArrowLeft ArrowRight" aria-haspopup="dialog"
            onClick={e => { if (!e.detail || !moved.current) select(); }}>
            <Icon aria-hidden="true" size={Icon === Palette ? "56%" : "51%"} strokeWidth={1.7} />
            <span>{name}</span>
          </button>
        ))}
      </div>
    </div>
  );
}
