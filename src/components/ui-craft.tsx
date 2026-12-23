"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";

import { triggerHaptic } from "@/lib/native-bridge";

/**
 * Tab Pill Glide — płynnie ślizgająca się pigułka aktywnej zakładki (2 lub 3 opcje).
 * Działa na czystym CSS transform (GPU), błyskawicznie (~180 ms) na telefonie i desktopie.
 */
export function SegmentedPillControl<T extends string>({
  options,
  value,
  onChange,
  className = "",
  buttonClassName = "py-1.5 text-xs",
  activeIndicatorClassName = "bg-(--accent)",
  activeIndicatorColorHex,
}: {
  options: readonly { id: T; label: ReactNode; activeColorHex?: string }[];
  value: T;
  onChange: (next: T) => void;
  className?: string;
  buttonClassName?: string;
  activeIndicatorClassName?: string;
  activeIndicatorColorHex?: string;
}) {
  const activeIdx = Math.max(
    0,
    options.findIndex((o) => o.id === value),
  );
  const count = Math.max(1, options.length);
  const activeOptColor = options[activeIdx]?.activeColorHex ?? activeIndicatorColorHex;

  return (
    <div
      role="tablist"
      className={`relative grid rounded-xl border border-(--border-subtle) bg-(--bg-elevated) p-1 font-semibold ${
        count === 3 ? "grid-cols-3" : "grid-cols-2"
      } ${className}`}
    >
      <span
        aria-hidden="true"
        style={{
          width: `calc((100% - 8px) / ${count})`,
          transform: `translateX(${activeIdx * 100}%)`,
          ...(activeOptColor ? { backgroundColor: activeOptColor } : {}),
        }}
        className={`pointer-events-none absolute top-1 bottom-1 left-1 rounded-[7px] shadow-xs transition-[transform,background-color] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none ${
          activeOptColor ? "" : activeIndicatorClassName
        }`}
      />
      {options.map((opt) => {
        const isSelected = opt.id === value;
        return (
          <button
            key={opt.id}
            type="button"
            role="tab"
            aria-selected={isSelected}
            onClick={() => {
              if (!isSelected) {
                triggerHaptic("selection");
                onChange(opt.id);
              }
            }}
            className={`relative z-10 inline-flex items-center justify-center gap-1.5 rounded-[7px] px-2 transition-colors duration-150 ${buttonClassName} ${
              isSelected ? "text-white" : "text-(--text-secondary) hover:text-foreground"
            }`}
          >
            {opt.label}
          </button>
        );
      })}
    </div>
  );
}

/**
 * Toggle squash — sprężysty przełącznik inspirowany iOS (kulka lekko rozciąga się przy naciśnięciu).
 */
export function SquashSwitch({
  checked,
  onChange,
  activeTrackClass = "bg-(--accent)",
  children,
  className = "",
  disabled = false,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  activeTrackClass?: string;
  children: ReactNode;
  className?: string;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      role="switch"
      disabled={disabled}
      aria-checked={checked}
      onClick={() => {
        if (disabled) return;
        triggerHaptic("selection");
        onChange(!checked);
      }}
      className={`pasazer-switch flex min-h-11 w-full items-center justify-between gap-3 rounded-xl border px-3 py-2 text-left transition disabled:cursor-not-allowed disabled:opacity-55 ${className}`}
    >
      <div className="min-w-0 flex-1">{children}</div>
      <span
        aria-hidden="true"
        className={`flex h-5.5 w-10 shrink-0 items-center rounded-full p-0.5 transition-colors duration-200 ${
          checked ? activeTrackClass : "bg-(--bg-hover)"
        }`}
      >
        <span
          className={`pasazer-switch-thumb size-4.5 rounded-full bg-white shadow-xs ${
            checked ? "translate-x-4.5" : "translate-x-0"
          }`}
        />
      </span>
    </button>
  );
}

/**
 * Crossfade icons with subtle scale + blur — płynna zamiana ikony bez „glitcha”.
 */
export function CrossfadeIcon({
  swapped,
  idle,
  active,
  className = "size-4",
}: {
  swapped: boolean;
  idle: ReactNode;
  active: ReactNode;
  className?: string;
}) {
  return (
    <span className={`relative inline-flex items-center justify-center ${className}`} aria-hidden="true">
      <span
        className={`absolute inset-0 flex items-center justify-center transition-all duration-160 ease-out motion-reduce:transition-none ${
          swapped ? "scale-75 opacity-0 blur-[1.5px]" : "scale-100 opacity-100 blur-0"
        }`}
      >
        {idle}
      </span>
      <span
        className={`absolute inset-0 flex items-center justify-center transition-all duration-160 ease-out motion-reduce:transition-none ${
          swapped ? "scale-100 opacity-100 blur-0" : "scale-75 opacity-0 blur-[1.5px]"
        }`}
      >
        {active}
      </span>
    </span>
  );
}

/**
 * Hold-to-confirm — bezpieczne przytrzymanie przycisku (~650 ms) z płynnie napełniającym się paskiem.
 * Chroni przed przypadkowym przerwaniem trasy w kieszeni i działa bezbłędnie na iOS/Android + klawiaturze.
 */
export function HoldToConfirmButton({
  onConfirm,
  holdMs = 650,
  children,
  holdingLabel = "Trzymaj…",
  hintLabel = "Przytrzymaj",
  ariaLabel,
  title,
  className = "",
}: {
  onConfirm: () => void;
  holdMs?: number;
  children: ReactNode;
  holdingLabel?: string;
  hintLabel?: string;
  ariaLabel?: string;
  title?: string;
  className?: string;
}) {
  const [holding, setHolding] = useState(false);
  const [showHint, setShowHint] = useState(false);
  const timerRef = useRef<number | null>(null);
  const hintTimerRef = useRef<number | null>(null);
  const confirmedRef = useRef(false);
  const startedAtRef = useRef(0);

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
      if (hintTimerRef.current !== null) window.clearTimeout(hintTimerRef.current);
    };
  }, []);

  const startHold = () => {
    if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    confirmedRef.current = false;
    startedAtRef.current = Date.now();
    setShowHint(false);
    setHolding(true);
    triggerHaptic("light");
    timerRef.current = window.setTimeout(() => {
      confirmedRef.current = true;
      setHolding(false);
      triggerHaptic("warning");
      onConfirm();
    }, holdMs);
  };

  const cancelHold = (showShortTapHint: boolean) => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    const elapsed = Date.now() - startedAtRef.current;
    setHolding(false);
    if (showShortTapHint && !confirmedRef.current && elapsed < holdMs) {
      setShowHint(true);
      if (hintTimerRef.current !== null) window.clearTimeout(hintTimerRef.current);
      hintTimerRef.current = window.setTimeout(() => setShowHint(false), 1600);
    }
  };

  return (
    <button
      type="button"
      aria-label={ariaLabel}
      title={title}
      onPointerDown={(e) => {
        if (e.button !== 0 && e.pointerType === "mouse") return;
        e.currentTarget.setPointerCapture?.(e.pointerId);
        startHold();
      }}
      onPointerUp={() => cancelHold(true)}
      onPointerCancel={() => cancelHold(false)}
      onLostPointerCapture={() => {
        if (!confirmedRef.current) cancelHold(false);
      }}
      onKeyDown={(e) => {
        if ((e.key === "Enter" || e.key === " ") && !e.repeat) {
          e.preventDefault();
          startHold();
        }
      }}
      onKeyUp={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          cancelHold(true);
        }
      }}
      onContextMenu={(e) => e.preventDefault()}
      className={`relative select-none touch-manipulation overflow-hidden ${className}`}
    >
      <span
        aria-hidden="true"
        style={{
          transitionDuration: holding ? `${holdMs}ms` : "140ms",
          transform: holding ? "scaleX(1)" : "scaleX(0)",
        }}
        className="pointer-events-none absolute inset-0 origin-left bg-[#DC2626]/85 transition-transform ease-linear motion-reduce:transition-none"
      />
      <span className={`relative z-10 inline-flex items-center gap-1 ${holding ? "text-white" : ""}`}>
        {holding ? holdingLabel : showHint ? hintLabel : children}
      </span>
    </button>
  );
}
