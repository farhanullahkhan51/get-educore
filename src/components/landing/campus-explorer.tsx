import { Link } from "@tanstack/react-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowRight, Landmark, UserPlus, Users, BookOpen, Crown, HeartHandshake, X, Minus, Plus, Maximize2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import campus from "@/assets/campus-aerial.webp.asset.json";

const IMG_W = 1792;
const IMG_H = 1008;
const MIN_Z = 1;
const MAX_Z = 4;
const FOCUS_Z = 2.8;

type Office = { id: string; name: string; place: string; x: number; y: number; icon: typeof Landmark; blurb: string; items: string[] };

const OFFICES: Office[] = [
  { id: "admissions", name: "Admissions Office", place: "Front Rotunda", x: 0.28, y: 0.4, icon: UserPlus, blurb: "Turn inquiries into enrolled students, with seat-aware section placement.", items: ["Inquiry pipeline", "Grade & section allotment", "Admission challans"] },
  { id: "academics", name: "Academic & Exam Wing", place: "Central Clocktower Block", x: 0.6, y: 0.24, icon: BookOpen, blurb: "Timetables, marks, report cards and promotions for Board and Cambridge.", items: ["Clash-free timetables", "Results & report cards", "Automatic promotions"] },
  { id: "finance", name: "Finance Office", place: "East Hall", x: 0.82, y: 0.46, icon: Landmark, blurb: "Fee vouchers, bank reconciliation and defaulter tracking in one ledger.", items: ["QR fee vouchers", "Defaulter reports", "Bank & wallet matching"] },
  { id: "staff", name: "Faculty & Staff Room", place: "South Courtyard", x: 0.58, y: 0.78, icon: Users, blurb: "Attendance, leave, payroll and homework diaries for every teacher.", items: ["Staff attendance & leave", "Payroll", "Homework diary"] },
  { id: "support", name: "Student Support Office", place: "North-East Pavilion", x: 0.9, y: 0.13, icon: HeartHandshake, blurb: "A portal where students and parents see fees, results and notices.", items: ["Student portal", "Bilingual circulars", "Certificates"] },
  { id: "principal", name: "Principal's Suite", place: "West Lodge", x: 0.275, y: 0.15, icon: Crown, blurb: "A live overview of every campus, fee recovery and academic health.", items: ["Principal dashboard", "Multi-campus overview", "AI assistant"] },
];

type View = { x: number; y: number; z: number };

export function CampusExplorer() {
  const box = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 1280, h: 720 });
  const [view, setView] = useState<View>({ x: 0, y: 0, z: 1 });
  const viewRef = useRef(view);
  viewRef.current = view;
  const [active, setActive] = useState<Office | null>(null);
  const [dragging, setDragging] = useState(false);
  const anim = useRef<number | null>(null);
  const drag = useRef<{ id: number; sx: number; sy: number; vx: number; vy: number; moved: boolean } | null>(null);
  const pinch = useRef(new Map<number, { x: number; y: number }>());

  // base scale so the image covers the viewport at z = 1
  const base = Math.max(size.w / IMG_W, size.h / IMG_H);
  const stageW = IMG_W * base;
  const stageH = IMG_H * base;

  const clamp = useCallback((v: View): View => {
    const z = Math.min(MAX_Z, Math.max(MIN_Z, v.z));
    const minX = size.w - stageW * z;
    const minY = size.h - stageH * z;
    return { z, x: Math.min(0, Math.max(minX, v.x)), y: Math.min(0, Math.max(minY, v.y)) };
  }, [size, stageW, stageH]);

  const centered = useCallback((): View => clamp({ z: 1, x: (size.w - stageW) / 2, y: (size.h - stageH) / 2 }), [clamp, size, stageW, stageH]);

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => { if (e) setSize({ w: e.contentRect.width, h: e.contentRect.height }); });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => { setView((v) => (v.z === 1 && !active ? centered() : clamp(v))); }, [size]); // eslint-disable-line react-hooks/exhaustive-deps

  const stop = () => { if (anim.current) cancelAnimationFrame(anim.current); anim.current = null; };

  const flyTo = useCallback((target: View, ms = 1400) => {
    stop();
    const t = clamp(target);
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) { setView(t); return; }
    const from = viewRef.current;
    const start = performance.now();
    const ease = (p: number) => (p < 0.5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2);
    const step = (now: number) => {
      const p = Math.min(1, (now - start) / ms);
      const e = ease(p);
      // arc the zoom out slightly mid-flight for a camera "lift"
      const lift = Math.sin(Math.PI * p) * 0.25 * Math.min(from.z, t.z);
      setView(clamp({ x: from.x + (t.x - from.x) * e, y: from.y + (t.y - from.y) * e, z: Math.max(MIN_Z, from.z + (t.z - from.z) * e - lift) }));
      if (p < 1) anim.current = requestAnimationFrame(step); else { setView(t); anim.current = null; }
    };
    anim.current = requestAnimationFrame(step);
  }, [clamp]);

  const focus = (o: Office) => {
    setActive(o);
    const panelOffset = size.w >= 768 ? -size.w * 0.17 : 0;
    const z = FOCUS_Z;
    flyTo({ z, x: size.w / 2 + panelOffset - o.x * stageW * z, y: size.h / 2 - o.y * stageH * z * (size.w >= 768 ? 1 : 0.85) - (size.w >= 768 ? 0 : size.h * 0.12) });
  };

  const reset = () => { setActive(null); flyTo(centered(), 1100); };

  const zoomAt = useCallback((factor: number, px: number, py: number) => {
    const v = viewRef.current;
    const nz = Math.min(MAX_Z, Math.max(MIN_Z, v.z * factor));
    const k = nz / v.z;
    setView(clamp({ z: nz, x: px - (px - v.x) * k, y: py - (py - v.y) * k }));
  }, [clamp]);

  const wheelRef = useRef<(e: WheelEvent) => void>(() => {});
  wheelRef.current = (e: WheelEvent) => {
    stop();
    const rect = box.current!.getBoundingClientRect();
    const dy = e.deltaY * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 100 : 1);
    zoomAt(Math.exp(-dy * 0.0018), e.clientX - rect.left, e.clientY - rect.top);
  };
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => { e.preventDefault(); wheelRef.current(e); };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, []);

  const onDown = (e: React.PointerEvent) => {
    stop();
    pinch.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pinch.current.size === 1) drag.current = { id: e.pointerId, sx: e.clientX, sy: e.clientY, vx: 0, vy: 0, moved: false };
  };
  const onMove = (e: React.PointerEvent) => {
    const prev = pinch.current.get(e.pointerId);
    if (!prev) return;
    if (pinch.current.size === 2) {
      const pts = [...pinch.current.values()];
      const other = pts.find((p) => p !== prev)!;
      const d0 = Math.hypot(prev.x - other.x, prev.y - other.y);
      const d1 = Math.hypot(e.clientX - other.x, e.clientY - other.y);
      const rect = box.current!.getBoundingClientRect();
      if (d0 > 0) zoomAt(d1 / d0, (e.clientX + other.x) / 2 - rect.left, (e.clientY + other.y) / 2 - rect.top);
      pinch.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
      return;
    }
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    const dx = e.clientX - prev.x;
    const dy = e.clientY - prev.y;
    if (!d.moved && Math.hypot(e.clientX - d.sx, e.clientY - d.sy) > 4) { d.moved = true; setDragging(true); (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId); }
    if (d.moved) {
      d.vx = dx; d.vy = dy;
      const v = viewRef.current;
      setView(clamp({ ...v, x: v.x + dx, y: v.y + dy }));
    }
    pinch.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
  };
  const onUp = (e: React.PointerEvent) => {
    pinch.current.delete(e.pointerId);
    const d = drag.current;
    if (d && d.id === e.pointerId) {
      drag.current = null;
      setDragging(false);
      if (d.moved && (Math.abs(d.vx) > 1 || Math.abs(d.vy) > 1)) {
        let vx = d.vx, vy = d.vy;
        const glide = () => {
          vx *= 0.92; vy *= 0.92;
          const v = viewRef.current;
          setView(clamp({ ...v, x: v.x + vx, y: v.y + vy }));
          anim.current = Math.abs(vx) + Math.abs(vy) > 0.3 ? requestAnimationFrame(glide) : null;
        };
        anim.current = requestAnimationFrame(glide);
      }
    }
  };

  const zoomBtn = (f: number) => flyTo(clampAround(viewRef.current, f, size), 400);
  function clampAround(v: View, f: number, s: { w: number; h: number }): View {
    const nz = Math.min(MAX_Z, Math.max(MIN_Z, v.z * f));
    const k = nz / v.z;
    return { z: nz, x: s.w / 2 - (s.w / 2 - v.x) * k, y: s.h / 2 - (s.h / 2 - v.y) * k };
  }

  const blur = active ? Math.min(1.5, (view.z - 1) * 0.6) : 0;

  return (
    <section className="relative h-[calc(100svh-65px)] min-h-[520px] w-full overflow-hidden bg-oxford text-oxford-foreground">
      <div
        ref={box}
        data-testid="campus-viewport"
        className={`absolute inset-0 touch-none select-none ${dragging ? "cursor-grabbing" : "cursor-grab"}`}
        onPointerDown={onDown}
        onPointerMove={onMove}
        onPointerUp={onUp}
        onPointerCancel={onUp}
      >
        <div className="absolute left-0 top-0 origin-top-left will-change-transform" style={{ width: stageW, height: stageH, transform: `translate3d(${view.x}px, ${view.y}px, 0) scale(${view.z})` }}>
          <img src={campus.url} alt="Aerial view of the EduCore campus" width={IMG_W} height={IMG_H} fetchPriority="high" draggable={false} className="h-full w-full object-cover" style={{ filter: blur ? `saturate(1.05)` : undefined }} />
          {OFFICES.map((o) => {
            const on = active?.id === o.id;
            return (
              <button
                key={o.id}
                type="button"
                aria-label={`Visit ${o.name}`}
                onPointerDown={(e) => e.stopPropagation()}
                onClick={() => focus(o)}
                className="group absolute"
                style={{ left: `${o.x * 100}%`, top: `${o.y * 100}%`, transform: `translate(-50%, -50%) scale(${1 / view.z})`, opacity: active && !on ? 0.35 : 1, transition: "opacity 400ms" }}
              >
                <span className="absolute left-1/2 top-1/2 h-12 w-12 -translate-x-1/2 -translate-y-1/2 animate-ping rounded-full bg-gold/50" />
                <span className={`relative grid h-11 w-11 place-items-center rounded-full border-2 border-white shadow-xl transition-transform group-hover:scale-110 ${on ? "bg-gold text-gold-foreground" : "bg-oxford text-gold"}`}>
                  <o.icon className="h-5 w-5" />
                </span>
                <span className="absolute left-1/2 top-full mt-2 -translate-x-1/2 whitespace-nowrap rounded-full bg-oxford/85 px-3 py-1 text-xs font-medium text-white shadow-lg backdrop-blur-sm">{o.name}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* vignette + intro copy */}
      <div className="pointer-events-none absolute inset-0 bg-linear-to-b from-oxford/30 via-transparent to-oxford/50" />
      <div className={`pointer-events-none absolute left-4 top-4 max-w-sm rounded-2xl border border-white/15 bg-oxford/60 p-5 backdrop-blur-md transition-opacity duration-500 md:bottom-24 md:left-8 md:top-auto ${active ? "opacity-0" : "opacity-100"}`}>
        <p className="text-[11px] uppercase tracking-[0.3em] text-gold">Welcome to the campus</p>
        <h1 className="mt-2 font-serif text-2xl font-semibold leading-tight text-white md:text-3xl">Step inside your school's operating system.</h1>
        <p className="mt-2 text-sm text-white/75">Drag to explore, scroll or pinch to zoom, and tap any office to walk in.</p>
      </div>

      {/* zoom controls */}
      <div className="absolute bottom-24 right-4 z-10 flex flex-col gap-2 md:bottom-6">
        <Button size="icon" variant="secondary" aria-label="Zoom in" onClick={() => zoomBtn(1.4)}><Plus className="h-4 w-4" /></Button>
        <Button size="icon" variant="secondary" aria-label="Zoom out" onClick={() => zoomBtn(1 / 1.4)}><Minus className="h-4 w-4" /></Button>
        <Button size="icon" variant="secondary" aria-label="Return to sky view" onClick={reset}><Maximize2 className="h-4 w-4" /></Button>
      </div>

      {/* office dock */}
      <div className={`absolute bottom-4 left-1/2 z-10 flex max-w-[calc(100%-2rem)] -translate-x-1/2 gap-2 overflow-x-auto rounded-full border border-white/15 bg-oxford/70 p-1.5 backdrop-blur-md transition-opacity ${active ? "pointer-events-none opacity-0 md:opacity-0" : "opacity-100"}`}>
        {OFFICES.map((o) => (
          <button key={o.id} type="button" onClick={() => focus(o)} className="flex shrink-0 items-center gap-1.5 rounded-full px-3 py-1.5 text-xs text-white/85 transition-colors hover:bg-white/10 hover:text-white">
            <o.icon className="h-3.5 w-3.5 text-gold" />{o.name}
          </button>
        ))}
      </div>

      {/* department card */}
      {active && (
        <div key={active.id} role="dialog" aria-label={active.name} className="absolute inset-x-3 bottom-3 z-20 animate-in fade-in slide-in-from-bottom-4 duration-700 md:inset-x-auto md:bottom-auto md:right-8 md:top-1/2 md:w-[360px] md:-translate-y-1/2 md:slide-in-from-right-6">
          <div className="rounded-2xl border border-white/20 bg-oxford/75 p-6 text-white shadow-2xl backdrop-blur-xl">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3">
                <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-gold text-gold-foreground"><active.icon className="h-5 w-5" /></span>
                <div className="min-w-0">
                  <p className="text-[11px] uppercase tracking-[0.2em] text-gold">{active.place}</p>
                  <h2 className="font-serif text-xl font-semibold">{active.name}</h2>
                </div>
              </div>
              <button type="button" aria-label="Close" onClick={reset} className="rounded-full p-1 text-white/70 hover:bg-white/10 hover:text-white"><X className="h-4 w-4" /></button>
            </div>
            <p className="mt-4 text-sm text-white/80">{active.blurb}</p>
            <ul className="mt-4 space-y-1.5 text-sm">
              {active.items.map((i) => <li key={i} className="flex items-center gap-2"><span className="h-1.5 w-1.5 rounded-full bg-gold" />{i}</li>)}
            </ul>
            <div className="mt-6 grid gap-2">
              <Link to="/auth"><Button className="w-full bg-gold text-gold-foreground hover:bg-gold/90">Sign in to the {active.name}</Button></Link>
              <Link to="/signup" search={{ plan: undefined }}><Button variant="outline" className="w-full border-white/30 bg-transparent text-white hover:bg-white/10 hover:text-white">Start 20-day free trial <ArrowRight className="ml-1 h-4 w-4" /></Button></Link>
              <button type="button" onClick={reset} className="mt-1 text-xs text-white/60 underline-offset-4 hover:text-white hover:underline">Return to sky view</button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
