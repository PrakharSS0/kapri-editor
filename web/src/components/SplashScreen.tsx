import { useEffect, useState } from "react";
import logo from "../assets/logo.png";

type SplashPhase = "enter" | "visible" | "exit" | "done";

const FADE_IN_MS = 700;
const HOLD_MS = 900;
const FADE_OUT_MS = 600;

interface SplashScreenProps {
  onFinished?: () => void;
}

export function SplashScreen({ onFinished }: SplashScreenProps) {
  const [phase, setPhase] = useState<SplashPhase>("enter");

  useEffect(() => {
    const reduceMotion = window.matchMedia(
      "(prefers-reduced-motion: reduce)"
    ).matches;
    const fadeIn = reduceMotion ? 0 : FADE_IN_MS;
    const fadeOut = reduceMotion ? 0 : FADE_OUT_MS;

    const rafId = window.requestAnimationFrame(() => setPhase("visible"));
    const exitTimer = window.setTimeout(
      () => setPhase("exit"),
      fadeIn + HOLD_MS
    );
    const doneTimer = window.setTimeout(() => {
      setPhase("done");
      onFinished?.();
    }, fadeIn + HOLD_MS + fadeOut);

    return () => {
      window.cancelAnimationFrame(rafId);
      window.clearTimeout(exitTimer);
      window.clearTimeout(doneTimer);
    };
  }, [onFinished]);

  if (phase === "done") return null;

  const isVisible = phase === "visible";
  const isExiting = phase === "exit";

  return (
    <div
      role="presentation"
      aria-hidden="true"
      className="fixed inset-0 z-100 flex items-center justify-center bg-black select-none"
      style={{
        opacity: isExiting ? 0 : 1,
        transition: `opacity ${FADE_OUT_MS}ms ease-in`,
        pointerEvents: isExiting ? "none" : "auto",
      }}
    >
      <img
        src={logo}
        alt=""
        width={768}
        height={768}
        draggable={false}
        className="w-40 h-40 sm:w-52 sm:h-52 object-contain"
        style={{
          opacity: isVisible ? 1 : 0,
          transform: isVisible ? "scale(1)" : "scale(0.96)",
          transition: `opacity ${FADE_IN_MS}ms ease-out, transform ${FADE_IN_MS}ms ease-out`,
        }}
      />
    </div>
  );
}
