"use client";

import { Menu, Orbit, Archive, Dumbbell, Utensils, Bell, ChevronDown, ChevronsLeft, ChevronsRight, Gamepad2, LayoutDashboard, LogOut, Moon, Settings, ShieldCheck, SquareKanban, Wallet, Sun, Target, UserRound } from "lucide-react";
import { useFavoriteBoards } from "@/components/boards/FavoriteBoards";
import { useFavoriteProjects } from "@/components/metas/FavoriteProjects";
import { BoardIcon } from "@/components/boards/BoardIcon";
import { Avatar } from "@/components/profile/ProfilePage";
import { Modal } from "@/components/ui/Modal";
import { InviteBell } from "@/components/InviteBell";
import Link from "next/link";
import { taskBoardLink } from "@/lib/task-board-link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, useState, type ComponentProps } from "react";
import { formatDayLong, todayKey } from "@/lib/time";
import { isTheme, type Theme, isDesign } from "@/lib/theme";
import { applyDesign, applyTheme, currentDesign, currentTheme } from "@/lib/theme-client";
import { watchWorkClock } from "@/lib/work-chime";
import type { MeDTO } from "@/lib/types";

type Tab = { href: string; label: string; short: string; icon: typeof LayoutDashboard };
type Section = { title: string; items: Tab[] };
type NavigationProps = { sections: Section[]; isActive: (href: string) => boolean };

const home = { href: "/", label: "Dashboard", short: "Início", icon: LayoutDashboard };
const boards = { href: "/quadros", label: "Quadros", short: "Quadros", icon: SquareKanban };
const goals = { href: "/metas", label: "Metas", short: "Metas", icon: Target };
const finance = { href: "/financeiro", label: "Financeiro", short: "Finanças", icon: Wallet };
const shortcuts = [home, boards, goals, finance];

function navigationSections(admin: boolean): Section[] {
  return [
    { title: "Geral", items: [
      home,
      finance,
      { href: "/lembretes", label: "Lembretes", short: "Lembretes", icon: Bell },
    ] },
    { title: "Profissional", items: [
      boards,
      ...(admin ? [{ href: "/agentes", label: "Agentes", short: "Agentes", icon: Orbit }] : []),
      { href: "/arquivadas", label: "Arquivadas", short: "Arquivo", icon: Archive },
    ] },
    { title: "Pessoal", items: [
      goals,
      { href: "/sono", label: "Sono", short: "Sono", icon: Moon },
      { href: "/lazer", label: "Lazer", short: "Lazer", icon: Gamepad2 },
    ] },
    { title: "Sistema", items: [
      { href: "/configuracoes", label: "Configurações", short: "Config.", icon: Settings },
      ...(admin ? [{ href: "/admin", label: "Admin", short: "Admin", icon: ShieldCheck }] : []),
    ] },
  ];
}

function SectionLabel({ title, rail = false }: { title: string; rail?: boolean }) {
  return (
    <div className={`mb-1 flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.1em] text-ink-2 ${rail ? "mx-3" : "mx-1"}`} aria-hidden="true">
      <span className={rail ? "v2-rail-label" : undefined}>{title}</span>
      <span className="h-px flex-1 bg-line-2" />
    </div>
  );
}

/** Resolve the account's current destination at click time, never from a prefetched redirect. */
function NavLink({ href, ...props }: ComponentProps<typeof Link>) {
  const router = useRouter();
  return <Link {...props} href={href} prefetch={href === "/quadros" ? false : undefined}
    onNavigate={href === "/quadros" ? async event => {
      event.preventDefault();
      try {
        const response = await fetch("/api/boards/ultimo", { cache: "no-store" });
        if (!response.ok) throw new Error("Não foi possível carregar o último quadro.");
        const { id } = await response.json();
        router.push(id ? `/quadros/${encodeURIComponent(id)}` : "/quadros?lista=1");
      } catch { router.push("/quadros"); }
    } : undefined} />;
}

export function Logo({ compact = false }: { compact?: boolean }) {
  return (
    <span className="flex items-center gap-2.5">
      <span className="relative flex h-7 w-7 items-center justify-center" aria-hidden>
        <svg viewBox="0 0 28 28" className="h-7 w-7" fill="currentColor">
          <rect x="3" y="15" width="6" height="10" rx="1.5" />
          <rect x="11" y="9" width="6" height="16" rx="1.5" />
          <rect x="19" y="3" width="6" height="22" rx="1.5" />
        </svg>
      </span>
      {/* compact: até o tablet só o ícone, para sobrar espaço no cabeçalho. */}
      <span className={`logo-word text-[1.05rem] font-semibold tracking-tight ${compact ? "hidden xl:inline" : ""}`}>Onerundred</span>
    </span>
  );
}

/** Data e hora atuais, atualizadas a cada 30 s (só após montar, para não divergir do servidor). */
function Clock() {
  const [full, setFull] = useState<string>("");
  const [short, setShort] = useState<string>("");
  useEffect(() => {
    const tick = () => {
      const now = new Date();
      const hhmm = now.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
      setFull(`${formatDayLong(todayKey())} · ${hhmm}`);
      setShort(`${now.toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit" })} · ${hhmm}`);
    };
    // Sincroniza o relógio com a hora do navegador ao montar e a cada 30 s.
    tick();
    const id = setInterval(tick, 30000);
    return () => clearInterval(id);
  }, []);
  // Até ~1800px só dia/mês e hora (o cabeçalho tem abas, sininho e avatar); acima, data por extenso.
  return (
    <>
      <span className="hidden whitespace-nowrap text-sm text-ink-2 tabular-nums xl:max-3xl:inline">{short}</span>
      <span className="hidden whitespace-nowrap text-sm text-ink-2 tabular-nums 3xl:inline">{full || formatDayLong(todayKey())}</span>
    </>
  );
}

function WorkIndicator({ running }: { running: boolean }) {
  if (!running) return null;
  return (
    <span className="pill pill-green">
      <span className="live-dot h-1.5 w-1.5 rounded-full bg-green" />
      <span className="hidden 2xl:inline">Trabalhando</span>
    </span>
  );
}

function UserMenu({ me, placement = "down" }: { me: MeDTO; placement?: "down" | "up" }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [theme, setTheme] = useState<Theme>("dark");
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    // Lê o tema já aplicado no <html> e acompanha trocas feitas em outra parte do app.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setTheme(currentTheme());
    const onChange = (e: Event) => setTheme((e as CustomEvent<Theme>).detail);
    window.addEventListener("theme-changed", onChange);
    return () => window.removeEventListener("theme-changed", onChange);
  }, []);

  function toggleTheme() {
    const next: Theme = theme === "dark" ? "light" : "dark";
    applyTheme(next);
    fetch("/api/settings", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ theme: next }) }).catch(() => {});
  }

  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", onDoc);
    return () => document.removeEventListener("mousedown", onDoc);
  }, [open]);

  async function logout() {
    await fetch("/api/auth/logout", { method: "POST" });
    router.replace("/login");
    router.refresh();
  }

  return (
    <div className="relative" ref={ref}>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="flex items-center gap-2 rounded-full border border-line bg-fill py-1 pl-1 pr-3 text-sm transition hover:bg-fill-2"
        aria-label="Menu do usuário"
      >
        <Avatar me={me} size={28} />
        {/* O nome fica no menu: no cabeçalho só a foto, para sobrar espaço para as abas. */}
      </button>
      {open && (
        <div className={`absolute z-40 w-56 rounded-xl border border-line-2 bg-surface-3 p-1 text-sm shadow-2xl ${placement === "up" ? "bottom-12 left-0" : "right-0 top-10"}`}>
          <div className="px-2 py-1.5">
            <div className="truncate font-medium">{me.name}</div>
            <div className="truncate text-xs text-ink-3">@{me.username} · {me.email}</div>
          </div>
          <div className="my-1 border-t border-line" />
          <Link href="/perfil" onClick={() => setOpen(false)} className="flex items-center gap-2 rounded-lg px-2 py-1.5 hover:bg-fill-2">
            <UserRound size={14} className="text-ink-3" /> Meu perfil
          </Link>
          <button type="button" onClick={toggleTheme} className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left hover:bg-fill-2">
            {theme === "dark" ? <Sun size={14} className="text-orange" /> : <Moon size={14} className="text-blue" />}
            {theme === "dark" ? "Tema claro" : "Tema escuro"}
          </button>
          <Link href="/arquivadas" onClick={() => setOpen(false)} className="flex items-center gap-2 rounded-lg px-2 py-1.5 hover:bg-fill-2 md:hidden">
            <Archive size={14} className="text-ink-3" /> Arquivadas
          </Link>
          <Link href="/configuracoes" onClick={() => setOpen(false)} className="flex items-center gap-2 rounded-lg px-2 py-1.5 hover:bg-fill-2 md:hidden">
            <Settings size={14} className="text-ink-3" /> Configurações
          </Link>
          {me.role === "admin" && <Link href="/agentes" onClick={() => setOpen(false)} className="flex items-center gap-2 rounded-lg px-2 py-1.5 hover:bg-fill-2 md:hidden">
            <Orbit size={14} className="text-blue" /> Agentes
          </Link>}
          {me.role === "admin" && (
            <Link
              href="/admin"
              onClick={() => setOpen(false)}
              className="flex items-center gap-2 rounded-lg px-2 py-1.5 hover:bg-fill-2"
            >
              <ShieldCheck size={14} className="text-green" /> Painel admin
            </Link>
          )}
          <button
            type="button"
            onClick={logout}
            className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left hover:bg-fill-2"
          >
            <LogOut size={14} className="text-ink-3" /> Sair
          </button>
        </div>
      )}
    </div>
  );
}

function BottomNav({ sections, isActive }: NavigationProps) {
  const [open, setOpen] = useState(false);
  const menuActive = open || (sections.some(section => section.items.some(t => isActive(t.href))) && !shortcuts.some(t => isActive(t.href)));
  const itemClass = (active: boolean) =>
    `flex w-full flex-col items-center gap-0.5 rounded-xl py-1 text-[11px] font-medium transition-colors ${active ? "text-ink" : "text-ink-2"}`;
  const iconClass = (active: boolean) =>
    `flex h-8 w-full max-w-11 items-center justify-center rounded-full ${active ? "bg-fill-3 text-orange" : ""}`;

  return (
    <>
      <nav
        className="fixed inset-x-0 bottom-0 z-40 border-t border-line bg-bg/92 px-2 pt-1.5 backdrop-blur-md md:hidden"
        style={{ paddingBottom: "calc(env(safe-area-inset-bottom, 0px) + 6px)" }}
        aria-label="Navegação principal"
      >
        <div className="mx-auto grid max-w-md grid-cols-5">
          {shortcuts.map(t => {
            const active = isActive(t.href);
            return (
              <NavLink key={t.href} href={t.href} className={itemClass(active)} aria-current={active ? "page" : undefined}>
                <span className={iconClass(active)}><t.icon size={20} strokeWidth={active ? 2.2 : 1.8} aria-hidden /></span>
                {t.short}
              </NavLink>
            );
          })}
          <button type="button" className={itemClass(menuActive)} aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(true)}>
            <span className={iconClass(menuActive)}><Menu size={20} aria-hidden /></span>
            Menu
          </button>
        </div>
      </nav>
      <Modal open={open} onClose={() => setOpen(false)} title={<span className="font-semibold">Menu</span>} panelClassName="my-auto max-w-md">
        <nav aria-label="Menu por assunto" className="grid gap-x-3 gap-y-5 min-[350px]:grid-cols-2">
          {sections.map(({ title, items }) => (
            <div key={title}>
              <SectionLabel title={title} />
              <ul aria-label={title}>
                {items.map(t => {
                  const active = isActive(t.href);
                  return (
                    <li key={t.href}>
                      <NavLink href={t.href} onClick={() => setOpen(false)} aria-current={active ? "page" : undefined}
                        className={`flex min-h-11 items-center gap-2 rounded-xl px-1.5 text-[13px] font-medium transition-colors hover:bg-fill-2 ${active ? "bg-orange/10 font-semibold text-ink" : "text-ink-2"}`}>
                        <t.icon size={17} className={active ? "shrink-0 text-orange" : "shrink-0"} aria-hidden />
                        {t.label}
                      </NavLink>
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
        </nav>
      </Modal>
    </>
  );
}

/** Relógio do Design 2.0: data por extenso em display e a hora ao lado (hora só após montar). */
function ClockV2() {
  const [hhmm, setHhmm] = useState("");
  useEffect(() => {
    const tick = () => setHhmm(new Date().toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" }));
    // Sincroniza com a hora do navegador ao montar e a cada 30 s.
    tick();
    const id = setInterval(tick, 30000);
    return () => clearInterval(id);
  }, []);
  return (
    <div className="min-w-0">
      <div className="v2-eyebrow">Onerundred · hoje</div>
      <div className="truncate font-display text-[1.45rem] font-semibold leading-tight tracking-tight sm:text-[1.7rem]">
        {formatDayLong(todayKey())}
        {hhmm && <span className="ml-2 text-ink-3 tabular-nums">{hhmm}</span>}
      </div>
    </div>
  );
}

const RAIL_KEY = "onerundred_rail";

/**
 * Design 2.0: trilho lateral fixo no PC, recolhível. Sem escolha salva, fica só com
 * ícones até xl e com nomes a partir de xl; o botão no rodapé fixa "expanded" ou
 * "collapsed" em <html data-rail> (CSS cuida da largura) e guarda no aparelho.
 */
function Rail({ sections, isActive, me }: NavigationProps & { me: MeDTO | null }) {
  const { boards: favorites } = useFavoriteBoards();
  const { projects: favoriteProjects } = useFavoriteProjects();
  const pathname = usePathname();
  function toggle() {
    const html = document.documentElement;
    const rail = document.querySelector<HTMLElement>(".v2-rail");
    const expandedNow = rail ? rail.offsetWidth > 100 : html.dataset.rail === "expanded";
    const next = expandedNow ? "collapsed" : "expanded";
    html.dataset.rail = next;
    try {
      localStorage.setItem(RAIL_KEY, next);
    } catch {
      /* sem armazenamento: vale só nesta página */
    }
  }
  return (
    <aside className="design-v2-only v2-rail fixed inset-y-0 left-0 z-30 hidden flex-col border-r border-line bg-surface md:flex" aria-label="Navegação principal">
      <Link href="/" className="v2-rail-head flex h-16 shrink-0 items-center border-b border-line">
        <Logo />
      </Link>
      <nav className="no-scrollbar flex-1 space-y-3 overflow-y-auto px-3 py-2" aria-label="Menu por assunto">
        {sections.map(({ title, items }) => (
          <div key={title}>
            <SectionLabel title={title} rail />
            <ul aria-label={title}>
              {items.map((t) => {
                const active = isActive(t.href);
                return (
                  <li key={t.href} className={["/quadros", "/metas"].includes(t.href) ? "rail-boards-group" : undefined}>
                    <NavLink href={t.href} title={t.label} aria-label={t.label} aria-current={active ? "page" : undefined} className={`v2-rail-item ${active ? "is-active" : ""}`}>
                      <t.icon size={18} strokeWidth={active ? 2.2 : 1.8} />
                      <span className="v2-rail-label">{t.label}</span>
                      {((t.href === "/quadros" && favorites.length > 0) || (t.href === "/metas" && favoriteProjects.length > 0)) && <ChevronDown size={12} className="rail-favorites-chevron" aria-hidden="true" />}
                    </NavLink>
                    {t.href === "/quadros" && favorites.length > 0 && <div className="rail-board-favorites"><div className="rail-board-favorites-clip"><ul className="rail-board-favorites-list" aria-label="Quadros favoritos">
                      {favorites.map((board) => <li key={board.id}>
                        <Link {...taskBoardLink(board.id, board.personalTaskBoard)} title={board.name}
                          aria-current={pathname === `/quadros/${board.id}` ? "page" : undefined}
                          className={`v2-rail-item ${pathname === `/quadros/${board.id}` ? "is-active" : ""}`}>
                          <BoardIcon type={board.type} symbol={board.symbol} size={15} />
                          <span className="v2-rail-label truncate">{board.name}</span>
                        </Link>
                      </li>)}
                    </ul></div></div>}
                    {t.href === "/metas" && favoriteProjects.length > 0 && <div className="rail-board-favorites"><div className="rail-board-favorites-clip">
                      <ul className="rail-board-favorites-list" aria-label="Projetos favoritos">
                        {favoriteProjects.map(project => <li key={project.href}>
                          <Link href={project.href} title={project.name} aria-current={pathname === project.href ? "page" : undefined}
                            className={`v2-rail-item ${pathname === project.href ? "is-active" : ""}`}>
                            {project.kind === "training" ? <Dumbbell size={15} /> : <Utensils size={15} />}
                            <span className="v2-rail-label truncate">{project.name}</span>
                          </Link>
                        </li>)}
                      </ul>
                    </div></div>}
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </nav>
      <div className="v2-rail-foot flex shrink-0 flex-col items-center gap-2 border-t border-line p-3">
        {me && <UserMenu me={me} placement="up" />}
        <span className="flex items-center gap-1">
          {me && <InviteBell key={me.id} admin={me.role === "admin"} inRail />}
          <button type="button" onClick={toggle} className="btn btn-ghost h-8 w-8 p-0" aria-label="Recolher ou expandir a barra lateral" title="Recolher / expandir">
            <ChevronsLeft size={16} className="v2-when-expanded" />
            <ChevronsRight size={16} className="v2-when-collapsed" />
          </button>
        </span>
      </div>
    </aside>
  );
}

/** Cache do usuário logado entre navegações (evita uma chamada por página). */
let meCache: MeDTO | null | undefined;

export function Nav() {
  const pathname = usePathname();
  const [me, setMe] = useState<MeDTO | null>(meCache ?? null);

  const [running, setRunning] = useState(false);
  const enabled = pathname !== "/login";
  useEffect(() => {
    if (enabled) return watchWorkClock(setRunning);
  }, [enabled]);

  useEffect(() => {
    if (pathname === "/login") return;
    const load = () =>
      fetch("/api/auth/me", { cache: "no-store" })
        .then((r) => (r.ok ? r.json() : Promise.reject(new Error("falha"))))
        .then((d) => {
          const next: MeDTO | null = d?.user ?? null;
          // Preferência da conta (vale em qualquer aparelho): aplica se diferir do que está na tela.
          if (next && isTheme(d.theme) && d.theme !== currentTheme()) applyTheme(d.theme);
          if (next && isDesign(d.design) && d.design !== currentDesign()) applyDesign(d.design);
          // Só guarda no cache quando há usuário; erro ou sessão ausente tentam de novo na próxima página.
          meCache = next ?? undefined;
          setMe(next);
        })
        .catch(() => {});
    if (!meCache) load();
    window.addEventListener("me-changed", load);
    return () => window.removeEventListener("me-changed", load);
  }, [pathname]);

  if (pathname === "/login") return null;

  const sections = navigationSections(me?.role === "admin");
  const isActive = (href: string) => (href === "/" ? pathname === "/" : pathname.startsWith(href));

  return (
    <>
    <BottomNav key={pathname} sections={sections} isActive={isActive} />

    {/* Design 2.0 "Atelier": trilho lateral no PC + faixa superior com a data em destaque. */}
    <Rail sections={sections} isActive={isActive} me={me} />
    <header className="design-v2-only design-v2-header mb-6 pt-4">
      <div className="flex items-end justify-between gap-3">
        <ClockV2 />
        <div className="flex shrink-0 items-center gap-2">
          <WorkIndicator running={running} />
          <span className="md:hidden">{me && <InviteBell key={me.id} admin={me.role === "admin"} />}</span>
          <span className="md:hidden">{me && <UserMenu me={me} />}</span>
        </div>
      </div>
    </header>

    <header className="design-v1-only sticky z-30 mb-6 pt-3" style={{ top: "env(safe-area-inset-top, 0px)" }}>
      <div className="card w-full bg-surface/90 px-4 py-2.5 shadow-[var(--shadow-float)] backdrop-blur-md sm:px-5">
        <div className="flex min-h-11 items-center gap-3 lg:gap-4 2xl:gap-6">
        <Link href="/" className="shrink-0">
          <Logo compact />
        </Link>

        <nav aria-label="Menu por assunto" className="@container/tabs no-scrollbar hidden min-w-0 flex-1 items-center gap-3 overflow-x-auto py-1 md:flex">
          {sections.map(({ title, items }) => (
            <div key={title} className="shrink-0">
              <SectionLabel title={title} />
              <ul aria-label={title} className="flex gap-0.5">
                {items.map(t => {
                  const active = isActive(t.href);
                  return (
                    <li key={t.href}>
                      <NavLink href={t.href} title={t.label} aria-label={t.label} aria-current={active ? "page" : undefined}
                        className={`flex min-h-10 items-center gap-1.5 whitespace-nowrap rounded-full px-3 text-[13px] transition-colors @min-[800px]/tabs:px-1.5 ${active ? "bg-fill-3 text-ink" : "text-ink-2 hover:bg-fill-2 hover:text-ink"}`}>
                        <t.icon size={15} className={active ? "text-orange" : undefined} aria-hidden />
                        <span className={title === "Sistema" ? "hidden @min-[940px]/tabs:inline" : "hidden @min-[800px]/tabs:inline"}>{t.short}</span>
                      </NavLink>
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
        </nav>

        <div className="ml-auto flex shrink-0 items-center gap-2 lg:gap-3">
          <WorkIndicator running={running} />
          <Clock />
          {me && <InviteBell key={me.id} admin={me.role === "admin"} />}
          {me && <UserMenu me={me} />}
        </div>
        </div>

      </div>
    </header>
    </>
  );
}
