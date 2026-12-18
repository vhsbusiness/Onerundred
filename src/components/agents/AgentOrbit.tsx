"use client";

import { useEffect, useId, useRef, useSyncExternalStore } from "react";
import { Megaphone, Palette, ShoppingBag, Sparkle } from "lucide-react";
import { globeRenderer } from "./orbit-globe";
import "./AgentOrbit.css";

const reduceMotion = "(prefers-reduced-motion: reduce)";
function listenMotion(callback: () => void) {
  const query = window.matchMedia(reduceMotion);
  query.addEventListener("change", callback);
  return () => query.removeEventListener("change", callback);
}

type Props = { pulse: number; adsPulse: number; status: string; onSelect: () => void; onSelectColors: () => void; onSelectAds: () => void };

function illuminate(beam: SVGGElement, reduced: boolean, count = 1) {
  return reduced
    ? beam.animate([{ opacity: 0.95 }, { opacity: 0 }], 700)
    : beam.animate([
      { opacity: 0, strokeDashoffset: "0" },
      { opacity: 1, offset: 0.12 },
      { opacity: 1, offset: 0.89 },
      { opacity: 0, strokeDashoffset: "-1px" },
    ], { duration: Math.max(650, Math.min(1300, 3000 / count)), iterations: count, easing: "ease-in-out" });
}

export default function AgentOrbit({ pulse, adsPulse, status, onSelect, onSelectColors, onSelectAds }: Props) {
  const id = useId();
  const scene = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const agent = useRef<HTMLButtonElement>(null);
  const link = useRef<SVGPathElement>(null);
  const signal = useRef<SVGGElement>(null);
  const colors = useRef<HTMLButtonElement>(null);
  const colorLink = useRef<SVGPathElement>(null);
  const colorSignal = useRef<SVGGElement>(null);
  const ads = useRef<HTMLButtonElement>(null);
  const adsLink = useRef<SVGPathElement>(null);
  const adsSignal = useRef<SVGGElement>(null);
  const angle = useRef(-0.73);
  const rotate = useRef<(radians: number) => void>(() => {});
  const moved = useRef(false);
  const previous = useRef(pulse);
  const paused = useSyncExternalStore(listenMotion, () => matchMedia(reduceMotion).matches, () => true);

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
      if (!paused && visible && !document.hidden) frame = requestAnimationFrame(animate);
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
    document.addEventListener("visibilitychange", play);
    return () => {
      cancelAnimationFrame(frame);
      size.disconnect();
      view.disconnect();
      root.removeEventListener("pointerdown", start);
      root.removeEventListener("pointermove", move);
      root.removeEventListener("lostpointercapture", stop);
      document.removeEventListener("visibilitychange", play);
    };
  }, [paused]);

  useEffect(() => {
    const count = pulse - previous.current;
    previous.current = pulse;
    if (count <= 0) return;
    const animation = illuminate(signal.current!, paused, count);
    return () => animation.cancel();
  }, [pulse, paused]);

  useEffect(() => {
    if (!adsPulse) return;
    const animation = illuminate(adsSignal.current!, paused);
    return () => animation.cancel();
  }, [adsPulse, paused]);

  return (
    <div className="agent-orbit-view" role="group" aria-label="Agentes em órbita" onKeyDown={e => {
      if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
      e.preventDefault();
      rotate.current(e.key === "ArrowLeft" ? -Math.PI / 8 : Math.PI / 8);
    }}>
      <div className="agent-orbit-scene" ref={scene}>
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
            { href: "#" + id + "-link", beam: signal, tone: "var(--orbit-ice)" },
            { href: "#" + id + "-colors", beam: colorSignal, tone: "var(--orbit-pink)" },
            { href: "#" + id + "-ads", beam: adsSignal, tone: "var(--orbit-ice)" },
          ].map(({ href, beam, tone }) => (
            <g key={href} color={tone} stroke="currentColor">
              <use href={href} strokeWidth="1" opacity=".42" />
              <g ref={beam} className="agent-orbit-signal" strokeLinecap="round" opacity="0">
                <use href={href} strokeWidth="2.5" strokeDasharray={paused ? undefined : "0.2 1"} />
                {!paused && <use href={href} stroke="var(--orbit-light)" strokeWidth="7" strokeDasharray="0.001 1" />}
              </g>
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
        <button type="button" ref={agent} className="agent-orbit-agent" title={status} aria-label={`Operador de ofertas, ${status}`}
          aria-keyshortcuts="ArrowLeft ArrowRight" aria-haspopup="dialog"
          onClick={e => { if (!e.detail || !moved.current) onSelect(); }}>
          <ShoppingBag aria-hidden="true" size="51%" strokeWidth={1.7} />
          <span>Operador de ofertas</span>
        </button>
        <button type="button" ref={colors} className="agent-orbit-agent agent-orbit-colors"
          aria-keyshortcuts="ArrowLeft ArrowRight" aria-haspopup="dialog"
          onClick={e => {
            if (e.detail && moved.current) return;
            illuminate(colorSignal.current!, paused);
            onSelectColors();
          }}>
          <Palette aria-hidden="true" size="56%" strokeWidth={1.7} />
          <span>Subagente de cores</span>
        </button>
        <button type="button" ref={ads} className="agent-orbit-agent agent-orbit-ads"
          aria-keyshortcuts="ArrowLeft ArrowRight" aria-haspopup="dialog"
          onClick={e => {
            if (e.detail && moved.current) return;
            illuminate(adsSignal.current!, paused);
            onSelectAds();
          }}>
          <Megaphone aria-hidden="true" size="51%" strokeWidth={1.7} />
          <span>Google Ads</span>
        </button>
      </div>
    </div>
  );
}
