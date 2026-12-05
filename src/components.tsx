import { ContentContext } from "./preferences";
import { useContext, useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { X, Gamepad2 } from "lucide-react";
export function Modal({
  title,
  children,
  onClose,
}: {
  title: string;
  children: ReactNode;
  onClose: () => void;
}) {
  const panel = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    const timer = setTimeout(() => {
      const dialog = panel.current;
      if (!dialog || dialog.contains(document.activeElement)) return;
      const field = dialog.querySelector<HTMLElement>(
        "input:not(:disabled):not([type=hidden]),textarea:not(:disabled),select:not(:disabled)",
      );
      (
        field ?? dialog.querySelector<HTMLElement>("button:not(:disabled)")
      )?.focus();
    }, 0);
    const handler = (e: KeyboardEvent) => {
      if (e.key === "Escape") close.current();
      if (e.key === "Tab") {
        const list = panel.current?.querySelectorAll<HTMLElement>(
          "button:not(:disabled),input:not(:disabled),select:not(:disabled)",
        );
        if (!list?.length) return;
        if (e.shiftKey && document.activeElement === list[0]) {
          e.preventDefault();
          list[list.length - 1].focus();
        } else if (
          !e.shiftKey &&
          document.activeElement === list[list.length - 1]
        ) {
          e.preventDefault();
          list[0].focus();
        }
      }
    };
    document.addEventListener("keydown", handler);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("keydown", handler);
      if (previous?.isConnected) previous.focus();
    };
  }, []);
  return (
    <div
      className="overlay"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className="modal"
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-label={title}
      >
        <header>
          <h2>{title}</h2>
          <button
            className="icon-button"
            aria-label="Close dialog"
            onClick={onClose}
          >
            <X size={20} />
          </button>
        </header>
        {children}
      </div>
    </div>
  );
}
/** Steam only serves a sharp portrait capsule under a fixed name; try it, then the stock image. */
function portraitSources(src: string) {
  const id = /\/steam\/apps\/(\d+)\//.exec(src)?.[1];
  return id
    ? [
        `https://shared.steamstatic.com/store_item_assets/steam/apps/${id}/library_600x900_2x.jpg`,
        `https://shared.steamstatic.com/store_item_assets/steam/apps/${id}/library_600x900.jpg`,
        src,
      ]
    : [src];
}
export function Art({
  src,
  title,
  portrait = false,
}: {
  src: string;
  title: string;
  portrait?: boolean;
}) {
  const [tier, setTier] = useState(0);
  const sources = portrait ? portraitSources(src) : [src];
  useEffect(() => setTier(0), [src]);
  const prefs = useContext(ContentContext),
    [failed, setFailed] = useState(false),
    [hovered, setHovered] = useState(false);
  const canvas = useRef<HTMLCanvasElement>(null);
  const gif = /\.gif(?:[?#]|$)/i.test(src),
    video = /\.(?:mp4|webm)(?:[?#]|$)/i.test(src);
  const animate = prefs.animatedArtwork || hovered;
  useEffect(() => {
    setFailed(false);
    setHovered(false);
  }, [src]);
  useEffect(() => {
    if (!gif || animate || !src) return;
    const picture = new Image();
    picture.onload = () => {
      const target = canvas.current;
      if (target) {
        target.width = picture.naturalWidth;
        target.height = picture.naturalHeight;
        target.getContext("2d")?.drawImage(picture, 0, 0);
      }
    };
    picture.onerror = () => setFailed(true);
    picture.src = src;
    return () => {
      picture.onload = null;
      picture.onerror = null;
    };
  }, [src, gif, animate]);
  if (!src || failed)
    return (
      <div className="art-fallback">
        <Gamepad2 size={36} />
        <span>{title}</span>
      </div>
    );
  if (video)
    return (
      <video
        src={src}
        muted
        loop
        playsInline
        autoPlay={prefs.animatedArtwork}
        preload="metadata"
        onMouseEnter={(event) => {
          void event.currentTarget.play().catch(() => {});
        }}
        onMouseLeave={(event) => {
          if (!prefs.animatedArtwork) event.currentTarget.pause();
        }}
        onError={() => setFailed(true)}
      />
    );
  if (gif && !animate)
    return (
      <canvas
        ref={canvas}
        role="img"
        aria-label={title}
        onMouseEnter={() => setHovered(true)}
      />
    );
  return (
    <img
      src={sources[Math.min(tier, sources.length - 1)]}
      alt=""
      loading="lazy"
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      onError={() =>
        tier + 1 < sources.length ? setTier(tier + 1) : setFailed(true)
      }
    />
  );
}

/** Horizontal scroller with a custom slider instead of the browser's scrollbar. */
export function HScroller({
  children,
  className,
  label = "Scroll",
}: {
  children: ReactNode;
  className?: string;
  label?: string;
}) {
  const view = useRef<HTMLDivElement>(null);
  const track = useRef<HTMLDivElement>(null);
  const drag = useRef<{ x: number; scroll: number } | null>(null);
  const [thumb, setThumb] = useState({ left: 0, width: 1 });
  const update = () => {
    const el = view.current;
    if (!el || el.scrollWidth <= 0) return;
    const next = {
      left: el.scrollLeft / el.scrollWidth,
      width: Math.min(1, el.clientWidth / el.scrollWidth),
    };
    // Keep the previous object when nothing visibly changed, so this never causes a render loop.
    setThumb((prev) =>
      Math.abs(prev.left - next.left) < 0.0005 && Math.abs(prev.width - next.width) < 0.0005
        ? prev
        : next,
    );
  };
  useEffect(() => {
    const el = view.current;
    if (!el) return;
    update();
    const resize = new ResizeObserver(update);
    const watch = () => {
      resize.disconnect();
      resize.observe(el);
      Array.from(el.children).forEach((child) => resize.observe(child));
    };
    watch();
    const children = new MutationObserver(() => {
      watch();
      update();
    });
    children.observe(el, { childList: true });
    const wheel = (event: WheelEvent) => {
      if (el.scrollWidth <= el.clientWidth || Math.abs(event.deltaX) > Math.abs(event.deltaY))
        return;
      event.preventDefault();
      el.scrollLeft += event.deltaY;
    };
    el.addEventListener("wheel", wheel, { passive: false });
    el.addEventListener("scroll", update, { passive: true });
    el.addEventListener("load", update, true);
    return () => {
      resize.disconnect();
      children.disconnect();
      el.removeEventListener("wheel", wheel);
      el.removeEventListener("scroll", update);
      el.removeEventListener("load", update, true);
    };
    // `update` only touches refs and a state setter, so subscribing once is correct.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const scrollTo = (fraction: number) => {
    const el = view.current;
    if (el) el.scrollLeft = fraction * el.scrollWidth - el.clientWidth / 2;
  };
  const hidden = thumb.width >= 0.999;
  return (
    <>
      <div ref={view} className={`${className ?? ""} hscroll-view`}>
        {children}
      </div>
      {!hidden && (
        <div
          ref={track}
          className="hscroll-track"
          onPointerDown={(event) => {
            const rect = track.current!.getBoundingClientRect();
            scrollTo((event.clientX - rect.left) / rect.width);
          }}
        >
          <div
            className="hscroll-thumb"
            role="scrollbar"
            aria-label={label}
            aria-orientation="horizontal"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(thumb.left * 100)}
            tabIndex={0}
            style={{
              left: `${thumb.left * 100}%`,
              width: `${thumb.width * 100}%`,
            }}
            onPointerDown={(event) => {
              event.stopPropagation();
              event.currentTarget.setPointerCapture(event.pointerId);
              drag.current = {
                x: event.clientX,
                scroll: view.current?.scrollLeft ?? 0,
              };
            }}
            onPointerMove={(event) => {
              const el = view.current;
              const rect = track.current?.getBoundingClientRect();
              if (!drag.current || !el || !rect) return;
              el.scrollLeft =
                drag.current.scroll +
                ((event.clientX - drag.current.x) / rect.width) * el.scrollWidth;
            }}
            onPointerUp={() => (drag.current = null)}
            onPointerCancel={() => (drag.current = null)}
            onKeyDown={(event) => {
              const el = view.current;
              if (!el) return;
              if (event.key === "ArrowRight") el.scrollLeft += 120;
              else if (event.key === "ArrowLeft") el.scrollLeft -= 120;
              else return;
              event.preventDefault();
            }}
          />
        </div>
      )}
    </>
  );
}
