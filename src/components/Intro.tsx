import { useEffect, useRef, useState, type ReactNode } from "react";
import logo from "../images/linus-gellhorn.svg?raw";
import logoUrl from "../images/linus-gellhorn.svg?url";
import { createRenderer, type Renderer } from "../intro/renderer";
import { cameraAt, contentAt, createView, smooth } from "../intro/scene";
import type { ScrollTo } from "../useSmoothScroll";

/** How often to rebuild the scene if the browser drops its WebGL context. */
const MAX_REBUILDS = 3;
const PART_DELAY = 0.35;
const PART_DURATION = 3;
/** Clouds keep out of this much of the middle once the content is up. */
const CONTENT_WIDTH = 900;

interface IntroProps {
  /** Shown through the "O", then filling the screen once we are past it. */
  children: ReactNode;
  reducedMotion: boolean;
  scrollTo: ScrollTo;
}

/**
 * The Simpsons opening: clouds part around the name, and scrolling flies
 * through the "O" to the content behind it. With reduced motion it is a still
 * picture above the content, and without WebGL2 it is just the logo.
 */
export default function Intro({
  children,
  reducedMotion,
  scrollTo,
}: IntroProps) {
  const sectionRef = useRef<HTMLElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const cueRef = useRef<HTMLButtonElement>(null);
  const windowRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const runwayRef = useRef<HTMLDivElement>(null);
  const [failed, setFailed] = useState(false);
  const [rebuilds, setRebuilds] = useState(0);
  const flying = !reducedMotion && !failed;

  useEffect(() => {
    if (failed) return;
    const section = sectionRef.current!;
    const stage = stageRef.current!;
    const cue = cueRef.current;
    const opening = windowRef.current!;
    const content = contentRef.current!;
    const runway = runwayRef.current;

    // A fresh canvas each time, because a disposed one cannot be reused.
    const canvas = document.createElement("canvas");
    canvas.setAttribute("aria-hidden", "true");
    canvas.className =
      "absolute inset-0 h-full w-full opacity-0 transition-opacity duration-700";
    stage.prepend(canvas);

    let renderer: Renderer | null = null;
    let disposed = false;
    let request = 0;
    let visible = true;
    let width = 1;
    let height = 1;
    let view = createView(1, 1);
    let quality = 1;
    let lastTime = 0;
    let elapsed = 0;
    let slowness = 0;
    let progress = -1;
    const pointer = { x: 0, y: 0 };
    const sway = { x: 0, y: 0 };

    const scrolled = () =>
      runway
        ? Math.min(
            Math.max(
              -section.getBoundingClientRect().top / runway.offsetHeight,
              0
            ),
            1
          )
        : 0;

    const measure = () => {
      width = stage.clientWidth;
      height = stage.clientHeight;
      view = createView(width, height);
      renderer?.resize(width, height, quality);
      // Resizing clears the canvas, so repaint before the browser shows it.
      if (flying) paint();
      else renderStill();
    };

    const renderStill = () =>
      renderer?.render({
        view,
        camera: cameraAt(view, 0, sway),
        parted: 1,
        flatten: 1,
        clearing: 0,
        time: 0,
      });

    const placeContent = (camera: ReturnType<typeof cameraAt>) => {
      const landed = progress > 0.995;
      const { scale, x, y, opening: hole } = contentAt(view, camera);
      content.style.transform = landed
        ? ""
        : `translate(${x * width}px, ${y * height}px) scale(${scale})`;
      opening.style.clipPath =
        hole && !landed
          ? `polygon(${hole.map((p) => `${p.x * width}px ${p.y * height}px`).join()})`
          : "";
      opening.style.opacity = String(smooth(0.42, 0.62, progress));
      opening.style.pointerEvents = progress > 0.9 ? "auto" : "none";
      if (cue) {
        const shown = smooth(PART_DURATION * 0.7, PART_DURATION, elapsed);
        const opacity = shown * (1 - smooth(0.01, 0.08, progress));
        cue.style.opacity = String(opacity);
        cue.style.visibility = opacity > 0 ? "visible" : "hidden";
      }
    };

    const paint = () => {
      if (!renderer) return;
      const camera = cameraAt(view, Math.max(progress, 0), sway);
      renderer.render({
        view,
        camera,
        parted: smooth(PART_DELAY, PART_DELAY + PART_DURATION, elapsed),
        flatten: smooth(0.72, 0.98, progress),
        clearing: Math.min(CONTENT_WIDTH / width, 1),
        time: elapsed,
      });
      placeContent(camera);
    };

    const tick = (now: number) => {
      request = requestAnimationFrame(tick);
      if (!renderer) return;
      const delta = Math.min((now - (lastTime || now)) / 1000, 0.1);
      lastTime = now;
      elapsed += delta;

      // Drop cloud resolution on devices that cannot keep up.
      if (delta > 0 && delta < 0.1) {
        slowness += (delta - slowness) * 0.05;
        if (slowness > 0.024 && elapsed > 1 && quality > 0.5) {
          quality = Math.max(quality * 0.8, 0.5);
          slowness = 0;
          renderer.resize(width, height, quality);
        }
      }

      const target = scrolled();
      if (progress < 0) {
        progress = target;
        // Reloaded part-way down: the clouds have already parted.
        if (target > 0.02) elapsed = PART_DELAY + PART_DURATION;
      }
      progress += (target - progress) * (1 - Math.exp(-delta * 14));
      if (Math.abs(target - progress) < 0.0005) progress = target;

      const follow = 1 - Math.exp(-delta * 2.5);
      sway.x += (pointer.x - sway.x) * follow;
      sway.y += (pointer.y - sway.y) * follow;

      paint();
    };

    const start = () => {
      cancelAnimationFrame(request);
      lastTime = 0;
      if (flying && visible && renderer) request = requestAnimationFrame(tick);
    };

    const onPointerMove = (event: PointerEvent) => {
      if (event.pointerType !== "mouse") return;
      pointer.x = (event.clientX / width) * 2 - 1;
      pointer.y = 1 - (event.clientY / height) * 2;
    };
    const onContextLost = () => {
      // Mobile browsers do this to background tabs. Start afresh rather than
      // falling back, which would change the page's height mid-scroll.
      if (disposed) return;
      if (rebuilds < MAX_REBUILDS) setRebuilds(rebuilds + 1);
      else setFailed(true);
    };

    const resizeObserver = new ResizeObserver(measure);
    const visibility = new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting;
      start();
    });
    canvas.addEventListener("webglcontextlost", onContextLost);
    window.addEventListener("pointermove", onPointerMove, { passive: true });

    const compact = window.matchMedia(
      "(pointer: coarse), (max-width: 767px)"
    ).matches;
    createRenderer(canvas, logo, compact)
      .then((created) => {
        if (disposed) return created.dispose();
        renderer = created;
        resizeObserver.observe(stage);
        visibility.observe(stage);
        measure();
        start();
        canvas.style.opacity = "1";
      })
      .catch((error) => {
        console.warn("Intro animation unavailable:", error);
        if (!disposed) setFailed(true);
      });

    return () => {
      disposed = true;
      cancelAnimationFrame(request);
      resizeObserver.disconnect();
      visibility.disconnect();
      window.removeEventListener("pointermove", onPointerMove);
      renderer?.dispose();
      canvas.remove();
      for (const element of [opening, content])
        element.removeAttribute("style");
    };
  }, [failed, flying, rebuilds]);

  const flyThrough = () => {
    const end = sectionRef.current!.offsetTop + runwayRef.current!.offsetHeight;
    scrollTo(end, 3.6);
  };

  return (
    <section ref={sectionRef} className="relative">
      <div
        ref={stageRef}
        className={`h-lvh overflow-hidden ${flying ? "sticky top-0" : "relative"}`}
      >
        {failed && (
          <img
            src={logoUrl}
            alt="Linus Gellhorn"
            className="absolute inset-0 m-auto w-full max-w-4xl"
          />
        )}
        {flying && (
          <button
            ref={cueRef}
            type="button"
            onClick={flyThrough}
            aria-label="Fly through to the main content"
            className="invisible absolute top-[calc(100svh-6rem)] left-1/2 z-10 flex h-14 w-14 -translate-x-1/2 cursor-pointer items-center justify-center rounded-full border-2 border-black bg-[#ffde00] text-black opacity-0 shadow-[-3px_4px_0_#000] outline-offset-4 outline-black focus-visible:outline-2"
          >
            <svg
              className="h-6 w-6 animate-bounce"
              fill="none"
              stroke="currentColor"
              viewBox="0 0 24 24"
              aria-hidden="true"
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth={3}
                d="M19 14l-7 7m0 0l-7-7m7 7V3"
              />
            </svg>
          </button>
        )}
      </div>

      <div
        ref={windowRef}
        className={
          flying
            ? "pointer-events-none sticky top-0 -mt-[100lvh] flex min-h-lvh items-center justify-center opacity-0"
            : "flex items-center justify-center py-20"
        }
      >
        <div ref={contentRef} className="w-full">
          {children}
        </div>
      </div>

      {flying && <div ref={runwayRef} className="h-[190lvh]" />}
    </section>
  );
}
