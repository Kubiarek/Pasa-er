"use client";

import { useState } from "react";
import {
  BookOpen,
  Briefcase,
  Building2,
  Check,
  Coffee,
  Dumbbell,
  GraduationCap,
  Heart,
  Home,
  MapPin,
  Music,
  Plus,
  ShoppingBag,
  Star,
  Stethoscope,
  TrainFront,
  Trees,
  Trophy,
  Users,
  Utensils,
  X,
} from "lucide-react";

import {
  sanitizeHexColor,
  SAVED_ROUTE_COLORS,
  type PinnedPlaceIcon,
  type SavedRouteColor,
} from "@/lib/favorites";
import { triggerHaptic } from "@/lib/native-bridge";

export const PRIMARY_ICON_OPTIONS: { id: PinnedPlaceIcon; label: string }[] = [
  { id: "home", label: "Dom" },
  { id: "school", label: "Szkoła" },
  { id: "work", label: "Praca" },
  { id: "gym", label: "Siłka" },
  { id: "pin", label: "Punkt" },
  { id: "heart", label: "Ulubione" },
];

export const ALL_ICON_OPTIONS: { id: PinnedPlaceIcon; label: string }[] = [
  ...PRIMARY_ICON_OPTIONS,
  { id: "shop", label: "Zakupy" },
  { id: "coffee", label: "Kawa" },
  { id: "food", label: "Jedzenie" },
  { id: "medical", label: "Lekarz" },
  { id: "sport", label: "Stadion" },
  { id: "park", label: "Park" },
  { id: "train", label: "Dworzec" },
  { id: "book", label: "Uczelnia" },
  { id: "music", label: "Kultura" },
  { id: "friends", label: "Znajomi" },
  { id: "city", label: "Centrum" },
  { id: "star", label: "Ważne" },
];

const EXTRA_COLOR_SWATCHES = [
  "#10B981",
  "#22C55E",
  "#84CC16",
  "#EAB308",
  "#F59E0B",
  "#F97316",
  "#EF4444",
  "#F43F5E",
  "#EC4899",
  "#D946EF",
  "#A855F7",
  "#8B5CF6",
  "#6366F1",
  "#3B82F6",
  "#0EA5E9",
  "#06B6D4",
  "#14B8A6",
  "#64748B",
];

export function PlaceIconGlyph({
  icon,
  className = "size-4",
}: {
  icon: PinnedPlaceIcon;
  className?: string;
}) {
  switch (icon) {
    case "home":
      return <Home className={className} strokeWidth={2} />;
    case "school":
      return <GraduationCap className={className} strokeWidth={2} />;
    case "work":
      return <Briefcase className={className} strokeWidth={2} />;
    case "gym":
      return <Dumbbell className={className} strokeWidth={2} />;
    case "heart":
      return <Heart className={className} strokeWidth={2} />;
    case "shop":
      return <ShoppingBag className={className} strokeWidth={2} />;
    case "coffee":
      return <Coffee className={className} strokeWidth={2} />;
    case "medical":
      return <Stethoscope className={className} strokeWidth={2} />;
    case "music":
      return <Music className={className} strokeWidth={2} />;
    case "park":
      return <Trees className={className} strokeWidth={2} />;
    case "train":
      return <TrainFront className={className} strokeWidth={2} />;
    case "sport":
      return <Trophy className={className} strokeWidth={2} />;
    case "book":
      return <BookOpen className={className} strokeWidth={2} />;
    case "food":
      return <Utensils className={className} strokeWidth={2} />;
    case "friends":
      return <Users className={className} strokeWidth={2} />;
    case "city":
      return <Building2 className={className} strokeWidth={2} />;
    case "star":
      return <Star className={className} strokeWidth={2} />;
    default:
      return <MapPin className={className} strokeWidth={2} />;
  }
}

/**
 * Kompaktowy rząd 6 głównych ikon + przycisk „+” otwierający okienko z 18 ikonami dla tras i miejsc.
 */
export function IconPickerRow({
  value,
  onChange,
}: {
  value: PinnedPlaceIcon;
  onChange: (next: PinnedPlaceIcon) => void;
}) {
  const [moreOpen, setMoreOpen] = useState(false);
  const isExtraSelected = !PRIMARY_ICON_OPTIONS.some((o) => o.id === value);

  return (
    <div className="space-y-2">
      <div className="grid grid-cols-7 gap-1.5">
        {PRIMARY_ICON_OPTIONS.map((opt) => (
          <button
            key={opt.id}
            type="button"
            title={opt.label}
            aria-label={opt.label}
            onClick={() => {
              triggerHaptic("selection");
              onChange(opt.id);
              setMoreOpen(false);
            }}
            className={`flex h-9 items-center justify-center rounded-xl border transition ${
              value === opt.id
                ? "border-(--accent-border) bg-(--accent-soft) text-(--accent-text)"
                : "border-(--border-subtle) bg-(--bg-elevated) text-(--text-secondary) hover:text-foreground"
            }`}
          >
            <PlaceIconGlyph icon={opt.id} className="size-4" />
          </button>
        ))}

        {/* Przycisk otwierający rozszerzony zestaw 18 ikon */}
        <button
          type="button"
          title="Więcej ikon"
          aria-label="Więcej ikon"
          onClick={() => {
            triggerHaptic("selection");
            setMoreOpen((prev) => !prev);
          }}
          className={`flex h-9 items-center justify-center rounded-xl border transition ${
            isExtraSelected || moreOpen
              ? "border-(--accent-border) bg-(--accent-soft) text-(--accent-text)"
              : "border-dashed border-(--border-strong) bg-(--bg-elevated) text-(--text-secondary) hover:text-foreground"
          }`}
        >
          {isExtraSelected ? <PlaceIconGlyph icon={value} className="size-4" /> : <Plus className="size-4" strokeWidth={2.2} />}
        </button>
      </div>

      {moreOpen && (
        <div className="rounded-xl border border-(--border-strong) bg-(--bg-elevated) p-2.5 shadow-lg">
          <div className="mb-2 flex items-center justify-between">
            <span className="text-[11px] font-semibold text-(--text-secondary)">Wybierz ikonę</span>
            <button
              type="button"
              onClick={() => setMoreOpen(false)}
              className="rounded p-0.5 text-(--text-muted) hover:text-foreground"
              aria-label="Zamknij wybór ikon"
            >
              <X className="size-3.5" />
            </button>
          </div>
          <div className="grid grid-cols-6 gap-1.5">
            {ALL_ICON_OPTIONS.map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => {
                  triggerHaptic("selection");
                  onChange(opt.id);
                  setMoreOpen(false);
                }}
                className={`flex flex-col items-center justify-center gap-0.5 rounded-lg border px-1 py-1.5 text-[10px] font-semibold transition ${
                  value === opt.id
                    ? "border-(--accent-border) bg-(--accent-soft) text-(--accent-text)"
                    : "border-(--border-subtle) bg-(--bg-card) text-(--text-secondary) hover:text-foreground"
                }`}
              >
                <PlaceIconGlyph icon={opt.id} className="size-4" />
                <span className="max-w-full truncate">{opt.label}</span>
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

/**
 * Kompaktowy rząd 6 kolorów bazowych + kolorowe kółko otwierające stylowy Color Picker (paleta + własny HEX).
 */
export function ColorPickerRow({
  color,
  customHex,
  onChange,
}: {
  color: SavedRouteColor;
  customHex?: string;
  onChange: (next: { color: SavedRouteColor; customColorHex?: string }) => void;
}) {
  const [pickerOpen, setPickerOpen] = useState(false);
  const [hexDraft, setHexDraft] = useState(customHex ?? "#EC4899");
  const hasCustom = Boolean(sanitizeHexColor(customHex));

  const applyCustom = (hex: string) => {
    const clean = sanitizeHexColor(hex);
    setHexDraft(hex);
    if (clean) {
      onChange({ color, customColorHex: clean });
    }
  };

  return (
    <div className="space-y-2">
      <div className="grid grid-cols-7 gap-1.5">
        {(Object.keys(SAVED_ROUTE_COLORS) as SavedRouteColor[]).map((cKey) => {
          const st = SAVED_ROUTE_COLORS[cKey];
          const active = !hasCustom && color === cKey;
          return (
            <button
              key={cKey}
              type="button"
              title={st.label}
              aria-label={st.label}
              onClick={() => {
                triggerHaptic("selection");
                onChange({ color: cKey, customColorHex: undefined });
                setPickerOpen(false);
              }}
              className={`flex h-9 items-center justify-center rounded-xl border transition ${
                active ? `${st.border} ${st.soft}` : "border-(--border-subtle) bg-(--bg-elevated)"
              }`}
            >
              <span className="flex size-4.5 items-center justify-center rounded-full" style={{ backgroundColor: st.dot }}>
                {active && <Check className="size-2.5 text-white" strokeWidth={3} />}
              </span>
            </button>
          );
        })}

        {/* Kolorowe kółko (tęczowy gradient) otwierające Color Picker */}
        <button
          type="button"
          title="Własny kolor (Color Picker)"
          aria-label="Wybierz własny kolor"
          onClick={() => {
            triggerHaptic("selection");
            setPickerOpen((prev) => !prev);
          }}
          className={`flex h-9 items-center justify-center rounded-xl border transition ${
            hasCustom || pickerOpen
              ? "border-(--accent-border) bg-(--accent-soft)"
              : "border-(--border-subtle) bg-(--bg-elevated) hover:border-(--border-strong)"
          }`}
        >
          <span
            className="flex size-5 items-center justify-center rounded-full border border-white/40 shadow-xs"
            style={{
              background: hasCustom
                ? customHex
                : "conic-gradient(#EF4444, #F59E0B, #10B981, #06B6D4, #3B82F6, #8B5CF6, #EC4899, #EF4444)",
            }}
          >
            {hasCustom && <Check className="size-2.5 text-white drop-shadow" strokeWidth={3} />}
          </span>
        </button>
      </div>

      {pickerOpen && (
        <div className="space-y-2.5 rounded-xl border border-(--border-strong) bg-(--bg-elevated) p-3 shadow-lg">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-semibold text-(--text-secondary)">Wybierz kolor trasy</span>
            <button
              type="button"
              onClick={() => setPickerOpen(false)}
              className="rounded p-0.5 text-(--text-muted) hover:text-foreground"
              aria-label="Zamknij color picker"
            >
              <X className="size-3.5" />
            </button>
          </div>

          <div className="grid grid-cols-9 gap-1.5">
            {EXTRA_COLOR_SWATCHES.map((swatch) => {
              const selected = sanitizeHexColor(customHex) === swatch;
              return (
                <button
                  key={swatch}
                  type="button"
                  onClick={() => {
                    triggerHaptic("selection");
                    applyCustom(swatch);
                  }}
                  aria-label={`Kolor ${swatch}`}
                  className="flex aspect-square items-center justify-center rounded-full border border-white/20 transition hover:scale-110"
                  style={{ backgroundColor: swatch }}
                >
                  {selected && <Check className="size-3 text-white drop-shadow" strokeWidth={3} />}
                </button>
              );
            })}
          </div>

          <div className="flex items-center gap-2 border-t border-(--border-subtle) pt-2">
            <label className="relative flex h-8 w-10 shrink-0 cursor-pointer items-center justify-center overflow-hidden rounded-lg border border-(--border-strong)">
              <input
                type="color"
                value={sanitizeHexColor(hexDraft) ?? "#EC4899"}
                onChange={(e) => applyCustom(e.target.value)}
                className="absolute inset-0 size-full cursor-pointer opacity-0"
                aria-label="Dowolny kolor z palety"
              />
              <span
                className="size-full"
                style={{ backgroundColor: sanitizeHexColor(hexDraft) ?? "#EC4899" }}
              />
            </label>
            <input
              type="text"
              value={hexDraft}
              maxLength={7}
              onChange={(e) => applyCustom(e.target.value)}
              placeholder="#EC4899"
              className="h-8 w-24 rounded-lg border border-(--border-subtle) bg-(--bg-card) px-2 font-mono text-xs uppercase text-foreground outline-none focus:border-(--accent)"
            />
            <span className="ml-auto text-[11px] text-(--text-muted)">Dowolny odcień</span>
          </div>
        </div>
      )}
    </div>
  );
}
