const nearbyStops = [
  { name: "Brama Portowa", distance: "240 m", lines: "1 · 3 · 7 · 8 · 10" },
  { name: "Plac Kościuszki", distance: "510 m", lines: "2 · 7 · 8 · 9" },
  { name: "Plac Zwycięstwa", distance: "680 m", lines: "61 · 75 · 86" },
];

export default function Home() {
  return (
    <main className="min-h-screen bg-[#f7f8f6] text-[#14211d]">
      <header className="mx-auto flex max-w-6xl items-center justify-between px-6 py-6 lg:px-8">
        <a className="text-xl font-semibold tracking-tight" href="#start">
          pasażer<span className="text-[#29725a]">.</span>
        </a>
        <div className="flex items-center gap-4 text-sm font-medium">
          <a className="hidden text-[#52615b] sm:block" href="#zrodla">Źródła danych</a>
          <button className="rounded-full bg-[#14211d] px-4 py-2.5 text-white transition hover:bg-[#29725a]">
            Zaloguj się
          </button>
        </div>
      </header>

      <section id="start" className="mx-auto max-w-6xl px-6 pb-12 pt-12 lg:px-8 lg:pb-20 lg:pt-20">
        <p className="mb-5 text-sm font-semibold uppercase tracking-[0.18em] text-[#29725a]">
          Szczecin · dane na żywo
        </p>
        <div className="grid gap-10 lg:grid-cols-[1.1fr_0.9fr] lg:items-end">
          <div>
            <h1 className="max-w-3xl text-5xl font-semibold leading-[1.03] tracking-[-0.055em] sm:text-6xl lg:text-7xl">
              Podróżuj pewniej po swoim mieście.
            </h1>
            <p className="mt-6 max-w-xl text-lg leading-8 text-[#52615b]">
              Rzeczywiste odjazdy, pozycje pojazdów i komunikaty ZDiTM — w jednym spokojnym widoku.
            </p>
          </div>
          <form className="rounded-3xl border border-[#dce3de] bg-white p-5 shadow-[0_16px_45px_rgba(20,33,29,0.08)]">
            <label className="block text-sm font-semibold" htmlFor="destination">Dokąd jedziesz?</label>
            <div className="mt-3 flex gap-3">
              <input id="destination" className="min-w-0 flex-1 rounded-xl border border-[#cfd9d3] px-4 py-3 outline-none placeholder:text-[#798780] focus:border-[#29725a] focus:ring-2 focus:ring-[#29725a]/20" placeholder="Przystanek, ulica lub miejsce" type="search" />
              <button className="rounded-xl bg-[#29725a] px-5 font-semibold text-white transition hover:bg-[#205a47]" type="button">Szukaj</button>
            </div>
            <p className="mt-3 text-xs leading-5 text-[#65736c]">W kolejnej wersji użyjemy lokalizacji wyłącznie po Twojej zgodzie.</p>
          </form>
        </div>
      </section>

      <section className="mx-auto max-w-6xl px-6 pb-16 lg:px-8">
        <div className="grid gap-5 lg:grid-cols-[1.25fr_0.75fr]">
          <section className="rounded-3xl bg-[#14211d] p-6 text-white sm:p-8">
            <div className="flex items-start justify-between gap-4">
              <div>
                <p className="text-sm font-medium text-[#b7c8c0]">Najbliższe przystanki</p>
                <h2 className="mt-1 text-2xl font-semibold tracking-tight">Wokół Ciebie</h2>
              </div>
              <span className="rounded-full bg-white/10 px-3 py-1.5 text-xs font-medium text-[#d9e6df]">wkrótce: GPS</span>
            </div>
            <div className="mt-7 divide-y divide-white/10">
              {nearbyStops.map((stop) => (
                <article className="flex items-center justify-between gap-4 py-4 first:pt-0" key={stop.name}>
                  <div>
                    <h3 className="font-semibold">{stop.name}</h3>
                    <p className="mt-1 text-sm text-[#b7c8c0]">{stop.lines}</p>
                  </div>
                  <p className="shrink-0 text-sm text-[#d9e6df]">{stop.distance}</p>
                </article>
              ))}
            </div>
          </section>

          <section className="rounded-3xl border border-[#dce3de] bg-white p-6 sm:p-8">
            <p className="text-sm font-medium text-[#52615b]">Stan sieci</p>
            <h2 className="mt-1 text-2xl font-semibold tracking-tight">Dane, którym można ufać</h2>
            <div className="mt-8 space-y-5">
              <div><p className="text-3xl font-semibold tracking-tight">co ~10 s</p><p className="mt-1 text-sm text-[#65736c]">pozycje pojazdów i aktualizacje kursów</p></div>
              <div className="border-t border-[#e6ebe8] pt-5"><p className="font-semibold">Źródło: ZDiTM Szczecin</p><p className="mt-1 text-sm leading-6 text-[#65736c]">Oficjalne dane GTFS i GTFS-Realtime. Zanim dodamy dane do widoku, pokażemy ich czas odświeżenia.</p></div>
            </div>
          </section>
        </div>
      </section>

      <footer id="zrodla" className="border-t border-[#dce3de] px-6 py-8 text-sm text-[#65736c] lg:px-8">
        <div className="mx-auto flex max-w-6xl flex-col justify-between gap-2 sm:flex-row"><p>Projekt w budowie · Szczecin jako pierwsze miasto.</p><p>Dane transportowe: ZDiTM Szczecin.</p></div>
      </footer>
    </main>
  );
}
