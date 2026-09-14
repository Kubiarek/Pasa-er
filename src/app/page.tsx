import { SearchBox } from "./search-box";

const benefits = [
  {
    number: "01",
    title: "Wiesz, kiedy wyjść",
    description: "Sprawdzisz rzeczywiste odjazdy, bez zgadywania i ciągłego odświeżania rozkładu.",
  },
  {
    number: "02",
    title: "Nic Cię nie zaskakuje",
    description: "Opóźnienia, odwołane kursy i utrudnienia zobaczysz tam, gdzie planujesz podróż.",
  },
  {
    number: "03",
    title: "Masz swoje miejsca pod ręką",
    description: "Zapiszesz przystanki, linie i trasy, z których korzystasz najczęściej.",
  },
];

export default function Home() {
  return (
    <main className="min-h-screen bg-[#f7f8f6] text-[#14211d]">
      <header className="mx-auto flex max-w-6xl items-center justify-between px-6 py-6 lg:px-8">
        <a className="text-xl font-semibold tracking-tight" href="#start">
          pasażer<span className="text-[#29725a]">.</span>
        </a>
        <div className="flex items-center gap-4 text-sm font-medium">
          <a className="hidden text-[#52615b] sm:block" href="#dlaczego">Dlaczego Pasażer?</a>
          <button className="rounded-full bg-[#14211d] px-4 py-2.5 text-white transition hover:bg-[#29725a]">
            Zaloguj się
          </button>
        </div>
      </header>

      <section id="start" className="mx-auto max-w-6xl px-6 pb-12 pt-12 lg:px-8 lg:pb-20 lg:pt-20">
        <p className="mb-5 text-sm font-semibold uppercase tracking-[0.18em] text-[#29725a]">
          Szczecin na start
        </p>
        <div className="grid gap-10 lg:grid-cols-[1.1fr_0.9fr] lg:items-end">
          <div>
            <h1 className="max-w-3xl text-5xl font-semibold leading-[1.03] tracking-[-0.055em] sm:text-6xl lg:text-7xl">
              Wiesz, kiedy ruszyć.
            </h1>
            <p className="mt-6 max-w-xl text-lg leading-8 text-[#52615b]">
              Pasażer pomaga sprawdzić, co jedzie, czy zdążysz na przystanek i czy po drodze coś się zmieniło.
            </p>
          </div>
          <div className="hidden">
            <SearchBox />
          </div>
          <div className="rounded-3xl border border-[#dce3de] bg-white p-5 shadow-[0_16px_45px_rgba(20,33,29,0.08)]">
            <div className="mb-4"><SearchBox /></div>
            <p className="text-sm font-semibold">Co dzieje się teraz?</p>
            <p className="mt-2 text-sm leading-6 text-[#65736c]">Zobacz aktualne pojazdy, ich kierunki i informacje o opóźnieniach.</p>
            <a className="mt-5 inline-flex rounded-xl bg-[#29725a] px-5 py-3 font-semibold text-white transition hover:bg-[#205a47]" href="/na-zywo">Zobacz ruch na żywo</a>
            <a className="mt-3 inline-flex text-sm font-semibold text-[#29725a] transition hover:text-[#205a47]" href="/plan">Zaplanuj podróż →</a>
            <p className="mt-3 text-xs leading-5 text-[#65736c]">Dane odświeżają się automatycznie. Źródło: ZDiTM Szczecin.</p>
          </div>
        </div>
      </section>

      <section id="dlaczego" className="mx-auto max-w-6xl px-6 pb-16 lg:px-8 lg:pb-24">
        <div className="rounded-3xl bg-[#14211d] px-6 py-8 text-white sm:px-8 sm:py-10">
          <p className="text-sm font-medium text-[#b7c8c0]">Po prostu łatwiejsza podróż</p>
          <h2 className="mt-2 max-w-xl text-3xl font-semibold tracking-[-0.035em] sm:text-4xl">
            Wszystko, czego potrzebujesz przed wyjściem z domu.
          </h2>
          <div className="mt-10 grid gap-7 md:grid-cols-3">
            {benefits.map((benefit) => (
              <article className="border-t border-white/15 pt-4" key={benefit.number}>
                <p className="text-sm font-semibold text-[#79c5a6]">{benefit.number}</p>
                <h3 className="mt-4 text-xl font-semibold">{benefit.title}</h3>
                <p className="mt-3 text-sm leading-6 text-[#b7c8c0]">{benefit.description}</p>
              </article>
            ))}
          </div>
        </div>
      </section>

      <section className="mx-auto max-w-6xl px-6 pb-16 lg:px-8">
        <div className="grid gap-5 border-t border-[#dce3de] pt-8 sm:grid-cols-2">
          <div>
            <p className="text-sm font-medium text-[#52615b]">Zaczynamy w Szczecinie</p>
            <h2 className="mt-2 text-2xl font-semibold tracking-tight">Tworzone z myślą o codziennych trasach.</h2>
          </div>
          <p className="max-w-md text-sm leading-6 text-[#65736c]">
            Korzystamy z oficjalnych danych ZDiTM o kursach, pojazdach i utrudnieniach. Gdy danych na żywo nie ma, powiemy to wprost.
          </p>
        </div>
      </section>

      <footer className="border-t border-[#dce3de] px-6 py-8 text-sm text-[#65736c] lg:px-8">
        <div className="mx-auto flex max-w-6xl flex-col justify-between gap-2 sm:flex-row"><p>Projekt w budowie · Szczecin jako pierwsze miasto.</p><p>Dane transportowe: ZDiTM Szczecin.</p></div>
      </footer>
    </main>
  );
}
