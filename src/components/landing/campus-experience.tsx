import { Canvas } from "@react-three/fiber";
import { Link } from "@tanstack/react-router";
import { ArrowLeft, ArrowRight, ArrowUpRight, KeyRound, LogIn, Mail, MoveHorizontal, ShieldCheck } from "lucide-react";
import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DEPARTMENTS, getDepartment, type DepartmentId } from "./campus-data";
import { campusYawForDepartment, panCampusByDrag, panCampusByKey } from "./campus-math";
import { CampusScene } from "./campus-scene";

export default function CampusExperience({ brandName }: { brandName: string }) {
  const [selectedId, setSelectedId] = useState<DepartmentId | null>(null);
  const [dialogId, setDialogId] = useState<DepartmentId | null>(null);
  const [inviteInfo, setInviteInfo] = useState(false);
  const [ready, setReady] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [reducedMotion] = useState(() => window.matchMedia("(prefers-reduced-motion: reduce)").matches);
  const targetPan = useRef(0);
  const dragMoved = useRef(false);
  const pointer = useRef({ id: -1, x: 0 });
  const dialogTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => () => {
    if (dialogTimer.current) clearTimeout(dialogTimer.current);
  }, []);

  const department = getDepartment(dialogId);

  const chooseDepartment = useCallback((id: DepartmentId) => {
    const chosen = getDepartment(id);
    if (!chosen) return;
    if (dialogTimer.current) clearTimeout(dialogTimer.current);
    setInviteInfo(false);
    setSelectedId(id);
    targetPan.current = campusYawForDepartment(chosen.angle);
    dialogTimer.current = setTimeout(() => setDialogId(id), reducedMotion ? 0 : 420);
  }, [reducedMotion]);

  function closeDialog(open: boolean) {
    if (open) return;
    if (dialogTimer.current) clearTimeout(dialogTimer.current);
    setDialogId(null);
    setSelectedId(null);
    setInviteInfo(false);
  }

  function onPointerDown(event: PointerEvent<HTMLDivElement>) {
    if (event.button !== 0) return;
    pointer.current = { id: event.pointerId, x: event.clientX };
    dragMoved.current = false;
    setDragging(true);
  }

  function onPointerMove(event: PointerEvent<HTMLDivElement>) {
    if (pointer.current.id !== event.pointerId) return;
    const delta = event.clientX - pointer.current.x;
    if (Math.abs(delta) > 2) {
      dragMoved.current = true;
      if (!event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.setPointerCapture(event.pointerId);
    }
    targetPan.current = panCampusByDrag(targetPan.current, delta);
    pointer.current.x = event.clientX;
  }

  function endDrag(event: PointerEvent<HTMLDivElement>) {
    if (pointer.current.id !== event.pointerId) return;
    pointer.current.id = -1;
    setDragging(false);
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
    setTimeout(() => { dragMoved.current = false; }, 0);
  }

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    event.preventDefault();
    targetPan.current = panCampusByKey(targetPan.current, event.key);
  }

  const markReady = useCallback(() => setReady(true), []);

  return (
    <section className="relative h-[calc(100svh-65px)] min-h-[720px] overflow-hidden bg-oxford text-oxford-foreground">
      <div
        className={`absolute inset-0 outline-none ${dragging ? "cursor-grabbing" : "cursor-grab"}`}
        role="application"
        aria-label="Interactive campus. Drag or use left and right arrow keys to explore the 180 degree view."
        tabIndex={0}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        onKeyDown={onKeyDown}
        data-scene-ready={ready ? "true" : undefined}
      >
        <Canvas
          shadows
          dpr={[1, 1.5]}
          camera={{ position: [0, 3.5, 14], fov: 47, near: 0.1, far: 160 }}
          gl={{ antialias: true, alpha: false, powerPreference: "high-performance" }}
          performance={{ min: 0.5 }}
        >
          <CampusScene
            selectedId={selectedId}
            targetPan={targetPan}
            dragMoved={dragMoved}
            reducedMotion={reducedMotion}
            onSelect={chooseDepartment}
            onReady={markReady}
          />
        </Canvas>
      </div>

      <div className="pointer-events-none absolute inset-x-0 top-0 h-72 bg-gradient-to-b from-oxford via-oxford/75 to-transparent" />
      <div className="pointer-events-none absolute inset-x-0 bottom-0 h-48 bg-gradient-to-t from-oxford via-oxford/85 to-transparent" />

      <div className="pointer-events-none relative z-10 mx-auto flex h-full max-w-7xl flex-col px-6 pb-6 pt-10 md:pt-12">
        <div className="mx-auto max-w-4xl text-center">
          <p className="text-[10px] uppercase tracking-[0.38em] text-gold md:text-xs">The digital campus is open</p>
          <h1 className="mt-4 font-serif text-4xl font-semibold leading-[1.03] tracking-tight md:text-6xl">
            Step inside your <em className="text-gold">institution.</em>
          </h1>
          <p className="mx-auto mt-4 max-w-2xl text-sm leading-6 text-oxford-foreground/75 md:text-base">
            {brandName} brings every office, classroom and record into one distinguished school management system.
          </p>
          <div className="pointer-events-auto mt-5 flex justify-center">
            <Link to="/signup" search={{ plan: undefined }} className="inline-flex items-center gap-2 rounded-full bg-oxford/85 px-4 py-2 text-xs font-medium text-gold underline-offset-4 backdrop-blur-sm hover:underline">
              New institution? Start your 20-day trial <ArrowUpRight className="h-3.5 w-3.5" />
            </Link>
          </div>
        </div>

        <div className="pointer-events-auto mt-auto">
          <div className="mb-4 flex items-center justify-center gap-3 text-[10px] uppercase tracking-[0.22em] text-oxford-foreground/65">
            <MoveHorizontal className="h-4 w-4 text-gold" />
            <span className="hidden sm:inline">Drag to explore · Select a door to enter</span>
            <span className="sm:hidden">Swipe · tap a department</span>
          </div>
          <div className="flex items-center gap-2">
            <Button
              type="button"
              variant="outline"
              size="icon"
              aria-label="Look left"
              onClick={() => { targetPan.current = panCampusByKey(targetPan.current, "ArrowLeft"); }}
              className="hidden shrink-0 border-gold/35 bg-oxford/70 text-gold hover:bg-gold hover:text-gold-foreground sm:inline-flex"
            >
              <ArrowLeft className="h-4 w-4" />
            </Button>
            <div className="flex min-w-0 flex-1 gap-2 overflow-x-auto rounded-lg border border-gold/20 bg-oxford/85 p-2 shadow-2xl backdrop-blur-md">
              {DEPARTMENTS.map((item, index) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => chooseDepartment(item.id)}
                  className={`group min-w-[132px] flex-1 rounded-md border px-3 py-2.5 text-left transition-colors sm:min-w-0 ${
                    selectedId === item.id
                      ? "border-gold bg-gold text-gold-foreground"
                      : "border-transparent text-oxford-foreground hover:border-gold/40 hover:bg-gold/10"
                  }`}
                >
                  <span className={`block text-[9px] uppercase tracking-[0.2em] ${selectedId === item.id ? "opacity-70" : "text-gold"}`}>
                    0{index + 1}
                  </span>
                  <span className="mt-0.5 block truncate font-serif text-sm font-semibold">{item.shortName}</span>
                </button>
              ))}
            </div>
            <Button
              type="button"
              variant="outline"
              size="icon"
              aria-label="Look right"
              onClick={() => { targetPan.current = panCampusByKey(targetPan.current, "ArrowRight"); }}
              className="hidden shrink-0 border-gold/35 bg-oxford/70 text-gold hover:bg-gold hover:text-gold-foreground sm:inline-flex"
            >
              <ArrowRight className="h-4 w-4" />
            </Button>
          </div>
        </div>
      </div>

      <Dialog open={Boolean(department)} onOpenChange={closeDialog}>
        <DialogContent className="overflow-hidden border-gold/30 bg-ivory p-0 sm:max-w-lg">
          {department && (
            <>
              <div className="bg-oxford px-7 py-7 text-oxford-foreground">
                <p className="text-[10px] uppercase tracking-[0.3em] text-gold">Welcome to {brandName}</p>
                <DialogHeader className="mt-3 text-left">
                  <DialogTitle className="font-serif text-3xl font-semibold">{department.name}</DialogTitle>
                  <DialogDescription className="pt-1 text-oxford-foreground/70">{department.audience}</DialogDescription>
                </DialogHeader>
              </div>
              <div className="px-7 py-6">
                <p className="text-sm leading-6 text-muted-foreground">{department.description}</p>

                {!inviteInfo ? (
                  <div className="mt-6 grid gap-3 sm:grid-cols-2">
                    <Link to="/auth" search={{ next: department.next }} className="w-full">
                      <Button className="w-full bg-oxford text-oxford-foreground hover:bg-oxford/90">
                        <LogIn className="mr-2 h-4 w-4" /> Sign in
                      </Button>
                    </Link>
                    <Button variant="outline" className="w-full border-gold/60" onClick={() => setInviteInfo(true)}>
                      <Mail className="mr-2 h-4 w-4" /> Get an invite
                    </Button>
                  </div>
                ) : (
                  <div className="mt-6 rounded-lg border border-gold/40 bg-background p-5 animate-in fade-in slide-in-from-bottom-2">
                    <div className="flex gap-3">
                      {department.id === "principal" ? <KeyRound className="mt-0.5 h-5 w-5 shrink-0 text-gold" /> : <ShieldCheck className="mt-0.5 h-5 w-5 shrink-0 text-gold" />}
                      <div>
                        <h3 className="font-serif text-lg font-semibold">
                          {department.id === "principal" ? "Open your own institution" : department.id === "classroom" ? "Your school issues your access" : "Invitation-only staff access"}
                        </h3>
                        <p className="mt-2 text-sm leading-6 text-muted-foreground">
                          {department.id === "principal"
                            ? "Create a secure workspace for your school, choose its academic system and begin your 20-day trial."
                            : department.id === "classroom"
                              ? "Ask your school for your student code and registered guardian phone number, then register to open the student and parent portal."
                              : "Your school administrator creates staff accounts from Users & Roles. Ask them for your login details, then return to this door to sign in."}
                        </p>
                      </div>
                    </div>
                    <div className="mt-5 flex flex-wrap gap-2">
                      {department.id === "principal" && (
                        <Link to="/signup" search={{ plan: undefined }}><Button className="bg-oxford text-oxford-foreground">Create your institution <ArrowRight className="ml-2 h-4 w-4" /></Button></Link>
                      )}
                      {department.id === "classroom" && (
                        <Link to="/auth" search={{ next: department.next, mode: "register", office: department.id }}>
                          <Button className="bg-oxford text-oxford-foreground">Register with student details <ArrowRight className="ml-2 h-4 w-4" /></Button>
                        </Link>
                      )}
                      <Button variant="ghost" onClick={() => setInviteInfo(false)}>Back</Button>
                    </div>
                  </div>
                )}
                <p className="mt-5 text-center text-[11px] text-muted-foreground">Secure, role-based access · Your school controls every invitation</p>
              </div>
            </>
          )}
        </DialogContent>
      </Dialog>
    </section>
  );
}
