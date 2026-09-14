"use client";

import { useEffect, useState } from "react";

type Place = { label: string; stopId?: string; latitude?: number; longitude?: number; kind: "stop" | "place" | "location" };
type Suggestion = { label: string; detail: string; href: string; type: "stop" | "line" };
type Leg = { line: string; mode: string; direction: string | null; board: { name: string; walkMinutes: number }; alight: { name: string; walkMinutes: number }; departureSeconds: number; arrivalSeconds: number };
type PlanResponse = { journeys: { legs: Leg[] }[]; message: string | null; isToday: boolean; date: string; direction: "earlier" | "later"; originStops: { name: string; walkMinutes: number }[]; destinationStops: { name: string; walkMinutes: number }[] };

const toDate = () => {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Warsaw", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date());
  const value = (type: Intl.DateTimeFormatPartTypes) => parts.find((part) => part.type === type)?.value ?? "";
  return `${value("year")}-${value("month")}-${value("day")}`;
};
const toTime = () => new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Warsaw", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date());
const toClock = (seconds: number) => `${String(Math.floor((seconds % 86400) / 3600)).padStart(2, "0")}:${String(Math.floor((seconds % 3600) / 60)).padStart(2, "0")}`;

function PlaceField({ title, value, onChange }: { title: string; value: Place | null; onChange: (place: Place | null) => void }) {
  const [query, setQuery] = useState(""); const [results, setResults] = useState<Suggestion[]>([]); const [places, setPlaces] = useState<Place[]>([]); const [loading, setLoading] = useState(false);
  useEffect(() => {
    if (query.trim().length < 2) return;
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      const response = await fetch(`/api/zditm/search?q=${encodeURIComponent(query.trim())}`, { signal: controller.signal });
      if (response.ok) setResults(((await response.json()) as { results: Suggestion[] }).results.filter((item) => item.type === "stop"));
    }, 220);
    return () => { controller.abort(); window.clearTimeout(timer); };
  }, [query]);
  const selectStop = (item: Suggestion) => { const stopId = decodeURIComponent(item.href.split("/").pop() ?? ""); onChange({ label: item.label, stopId, kind: "stop" }); setQuery(""); setResults([]); };
  const findAddress = async () => {
    if (query.trim().length < 3) return; setLoading(true);
    try { const response = await fetch(`/api/plan/geocode?q=${encodeURIComponent(query.trim())}`); if (response.ok) setPlaces((await response.json() as { results: { label: string; latitude: number; longitude: number }[] }).results.map((item) => ({ ...item, kind: "place" }))); } finally { setLoading(false); }
  };
  const useLocation = () => navigator.geolocation?.getCurrentPosition((position) => onChange({ label: "Moja bieżąca lokalizacja", latitude: position.coords.latitude, longitude: position.coords.longitude, kind: "location" }), () => alert("Przeglądarka nie udostępniła lokalizacji. Wybierz przystanek albo adres."), { enableHighAccuracy: true, timeout: 10_000 });
  return <div className="rounded-2xl border border-[#dce3de] bg-white p-4">
    <p className="text-sm font-semibold text-[#52615b]">{title}</p>
    {value ? <div className="mt-2 flex items-center justify-between gap-3 rounded-xl bg-[#e8f3ec] px-3 py-3"><span className="font-semibold text-[#205a47]">{value.label}</span><button className="text-sm font-semibold text-[#52615b] hover:text-[#14211d]" type="button" onClick={() => onChange(null)}>Zmień</button></div> : <>
      <input className="mt-2 w-full rounded-xl border border-[#cfd9d3] px-3 py-3 outline-none focus:border-[#29725a]" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Przystanek, ulica albo miejsce" />
      <div className="mt-2 flex flex-wrap gap-2"><button className="rounded-lg bg-[#edf2ef] px-3 py-2 text-sm font-semibold text-[#205a47] hover:bg-[#dff0e8]" type="button" onClick={useLocation}>Użyj mojej lokalizacji</button><button className="rounded-lg bg-[#edf2ef] px-3 py-2 text-sm font-semibold text-[#205a47] hover:bg-[#dff0e8]" type="button" onClick={findAddress}>{loading ? "Szukam…" : "Szukaj adresu"}</button></div>
      {(results.length > 0 || places.length > 0) && <div className="mt-3 divide-y divide-[#e4e9e6] rounded-xl border border-[#dce3de]">{results.map((item) => <button type="button" onClick={() => selectStop(item)} className="block w-full px-3 py-3 text-left hover:bg-[#f4f7f5]" key={item.href}><span className="block font-semibold">{item.label}</span><span className="text-xs text-[#65736c]">{item.detail}</span></button>)}{places.map((place) => <button type="button" onClick={() => { onChange(place); setPlaces([]); setQuery(""); }} className="block w-full px-3 py-3 text-left hover:bg-[#f4f7f5]" key={place.label}><span className="block font-semibold">{place.label}</span><span className="text-xs text-[#65736c]">adres / miejsce · OpenStreetMap</span></button>)}</div>}</>}
  </div>;
}

export function JourneyPlanner() {
  const [origin, setOrigin] = useState<Place | null>(null); const [destination, setDestination] = useState<Place | null>(null);
  const [date, setDate] = useState(toDate); const [time, setTime] = useState(toTime); const [data, setData] = useState<PlanResponse | null>(null); const [error, setError] = useState(""); const [planning, setPlanning] = useState(false); const [history, setHistory] = useState<{ origin: Place; destination: Place; date: string; time: string }[]>([]);
  useEffect(() => {
    const timer = window.setTimeout(() => {
      try { setHistory(JSON.parse(localStorage.getItem("pasazer-journey-history") ?? "[]")); } catch { setHistory([]); }
    }, 0);
    return () => window.clearTimeout(timer);
  }, []);
  const plan = async (direction: "earlier" | "later" = "later", requestedTime = time, remember = true) => {
    if (!origin || !destination) { setError("Wybierz punkt startowy i cel podróży."); return; }
    setError(""); setPlanning(true);
    try {
      const response = await fetch("/api/plan/route", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ origin, destination, date, time: requestedTime, direction }) });
      const payload = await response.json() as PlanResponse & { error?: string };
      if (!response.ok) { setError(payload.error ?? "Nie udało się wyszukać trasy."); return; }
      setTime(requestedTime); setData(payload);
      if (remember) {
        const next = [{ origin, destination, date, time: requestedTime }, ...history.filter((item) => item.origin.label !== origin.label || item.destination.label !== destination.label)].slice(0, 5);
        setHistory(next); localStorage.setItem("pasazer-journey-history", JSON.stringify(next));
      }
    } finally { setPlanning(false); }
  };
  return <section>
    <p className="text-sm font-semibold uppercase tracking-[0.18em] text-[#29725a]">Szczecin · planer podróży</p><h1 className="mt-3 max-w-2xl text-4xl font-semibold tracking-[-0.04em] sm:text-5xl">Zaplanuj drogę, zanim wyjdziesz.</h1><p className="mt-4 max-w-2xl text-[#52615b]">Wybierz przystanki, adresy albo swoją lokalizację. Godzina domyślnie jest ustawiona na teraz.</p>
    <div className="mt-8 grid gap-5 lg:grid-cols-[1fr_1fr_auto] lg:items-end"><PlaceField title="Skąd?" value={origin} onChange={setOrigin} /><PlaceField title="Dokąd?" value={destination} onChange={setDestination} /><button type="button" disabled={planning} onClick={() => void plan()} className="group flex min-h-14 items-center justify-center gap-3 rounded-2xl bg-[#29725a] px-7 py-4 font-semibold text-white shadow-[0_12px_24px_rgba(41,114,90,0.26)] transition hover:-translate-y-0.5 hover:bg-[#205a47] hover:shadow-[0_16px_30px_rgba(41,114,90,0.32)] disabled:cursor-wait disabled:opacity-70"><span className="flex size-7 items-center justify-center rounded-full bg-white/15 text-lg transition group-hover:translate-x-0.5">→</span>{planning ? "Szukam połączeń…" : "Zaplanuj trasę"}</button></div>
    <div className="mt-5 flex flex-wrap gap-3 rounded-2xl border border-[#dce3de] bg-white p-4"><label className="text-sm font-semibold">Data<input className="ml-2 rounded-lg border border-[#cfd9d3] px-2 py-1.5 font-normal" type="date" value={date} onChange={(event) => setDate(event.target.value)} /></label><label className="text-sm font-semibold">Wyjazd od<input className="ml-2 rounded-lg border border-[#cfd9d3] px-2 py-1.5 font-normal" type="time" value={time} onChange={(event) => setTime(event.target.value)} /></label></div>
    {history.length > 0 && <div className="mt-6"><p className="text-sm font-semibold text-[#52615b]">Ostatnie trasy — zapisane tylko na tym urządzeniu</p><div className="mt-2 flex flex-wrap gap-2">{history.map((item, index) => <button type="button" key={`${item.origin.label}-${item.destination.label}-${index}`} onClick={() => { setOrigin(item.origin); setDestination(item.destination); setDate(item.date); setTime(item.time); }} className="rounded-full border border-[#dce3de] bg-white px-3 py-2 text-sm hover:border-[#29725a]">{item.origin.label} → {item.destination.label}</button>)}</div></div>}
    {error && <p className="mt-6 rounded-2xl bg-[#fff3ef] p-4 text-sm text-[#923d26]">{error}</p>}
    {data && <div className="mt-8 rounded-3xl bg-[#14211d] p-6 text-white sm:p-8"><p className="text-sm font-medium text-[#9acbb5]">{data.isToday ? "Rozkład na dziś" : "Rozkład planowany"} · {data.date}</p><p className="mt-2 text-xs text-[#b7c8c0]">Godziny planera pochodzą z rozkładu ZDiTM. Opóźnienia na żywo sprawdzisz przy konkretnym kursie i przystanku.</p>{data.journeys.length ? <><div className="mt-5 space-y-4">{data.journeys.map((journey, index) => <article className="rounded-2xl bg-white/8 p-5" key={index}>{journey.legs.map((leg, legIndex) => <div className="flex gap-4" key={`${leg.line}-${legIndex}`}><div className="text-xl font-semibold tabular-nums">{toClock(leg.departureSeconds)}<br/><span className="text-sm text-[#b7c8c0]">{toClock(leg.arrivalSeconds)}</span></div><div><p><span className="mr-2 rounded-lg bg-[#79c5a6] px-2 py-1 text-sm font-bold text-[#14211d]">{leg.line}</span> {leg.direction ?? "kierunek w aktualizacji"}</p><p className="mt-2 text-sm text-[#d3e3db]">{leg.board.name} → {leg.alight.name}</p></div></div>)}</article>)}</div><div className="mt-6 flex flex-wrap justify-between gap-3 border-t border-white/15 pt-5"><button type="button" disabled={planning} onClick={() => { const first = Math.min(...data.journeys.map((journey) => journey.legs[0]?.departureSeconds ?? Number.MAX_SAFE_INTEGER)); if (Number.isFinite(first)) void plan("earlier", toClock(Math.max(0, first - 60)), false); }} className="rounded-xl border border-white/25 px-4 py-2.5 text-sm font-semibold transition hover:bg-white/10 disabled:opacity-50">← Pokaż wcześniejsze</button><button type="button" disabled={planning} onClick={() => { const last = Math.max(...data.journeys.map((journey) => journey.legs[0]?.departureSeconds ?? 0)); if (last > 0) void plan("later", toClock(last + 60), false); }} className="rounded-xl bg-[#79c5a6] px-4 py-2.5 text-sm font-bold text-[#14211d] transition hover:bg-[#a0d6bd] disabled:opacity-50">Pokaż późniejsze →</button></div></> : <p className="mt-4 text-[#d3e3db]">{data.message}</p>}</div>}
  </section>;
}
