import type { Metadata } from "next";
import Link from "next/link";
import { ShieldCheck } from "lucide-react";

import { SiteHeader } from "@/components/site-header";
import { SmartBackButton } from "@/components/smart-back";

export const metadata: Metadata = {
  title: "Polityka prywatności — Pasażer Szczecin",
  description:
    "Informacje o prywatności, geolokalizacji, plikach lokalnych i źródłach otwartych danych w aplikacji Pasażer Szczecin.",
};

export default function PrivacyPolicyPage() {
  return (
    <div className="flex min-h-screen flex-col bg-background text-foreground">
      <SiteHeader />

      <main id="main-content" className="mx-auto w-full max-w-3xl flex-1 px-4 pb-24 pt-5 sm:px-6 lg:px-8">
        <div className="flex flex-wrap items-center gap-3">
          <SmartBackButton />
          <p className="text-xs font-semibold uppercase tracking-[0.16em] text-(--accent-text)">
            Prywatność i licencje
          </p>
        </div>

        <div className="mt-4 flex items-center gap-3">
          <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-(--accent-soft) text-(--accent-text)">
            <ShieldCheck className="size-5" strokeWidth={2} />
          </span>
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-foreground sm:text-3xl">
              Polityka prywatności
            </h1>
            <p className="text-xs text-(--text-secondary)">
              Ostatnia aktualizacja: grudzień 2026 · Pasażer Szczecin (nieoficjalna aplikacja transportowa)
            </p>
          </div>
        </div>

        <div className="mt-6 space-y-5 rounded-2xl border border-(--border-subtle) bg-(--bg-card) p-5 text-sm leading-6 text-(--text-secondary) sm:p-6">
          <section className="space-y-2">
            <h2 className="text-base font-bold text-foreground">1. Brak kont, brak śledzenia, zero sprzedaży danych</h2>
            <p>
              Aplikacja <strong className="text-foreground">Pasażer Szczecin</strong> nie wymaga zakładania konta ani
              podawania danych osobowych (imienia, nazwiska, adresu e-mail ani numeru telefonu). Nie stosujemy plików
              cookie reklamowych ani zewnętrznych skryptów śledzących.
            </p>
          </section>

          <section className="space-y-2">
            <h2 className="text-base font-bold text-foreground">2. Lokalizacja (GPS)</h2>
            <p>
              Dostęp do lokalizacji urządzenia (GPS) jest całkowicie opcjonalny i wykorzystywany wyłącznie na Twoje
              wyraźne żądanie (np. po kliknięciu przycisku <strong className="text-foreground">GPS</strong> lub
              przypiętego miejsca), aby wyznaczyć najbliższy przystanek lub trasę przejazdu. Współrzędne są przetwarzane
              wyłącznie na czas obliczenia trasy i <strong className="text-foreground">nie są trwale zapisywane</strong>{" "}
              w żadnej bazie danych ani udostępniane podmiotom trzecim.
            </p>
          </section>

          <section className="space-y-2">
            <h2 className="text-base font-bold text-foreground">3. Dane zapisywane lokalnie na urządzeniu</h2>
            <p>
              Wybrany motyw (Dark/Light Mode), przypięte miejsca, ulubione przystanki, zapisane trasy oraz ostatnie
              wyszukiwania są przechowywane wyłącznie lokalnie w pamięci przeglądarki / urządzenia (
              <code className="rounded bg-(--bg-elevated) px-1.5 py-0.5 text-xs text-foreground">localStorage</code>).
              Możesz je w każdej chwili usunąć w zakładce{" "}
              <Link href="/ulubione" className="font-semibold text-(--accent-text) hover:underline">
                Zapisane
              </Link>{" "}
              lub czyszcząc dane witryny / aplikacji.
            </p>
          </section>

          <section className="space-y-2">
            <h2 className="text-base font-bold text-foreground">4. Otwarte źródła danych i atrybucja</h2>
            <p>
              <strong className="text-foreground">Pasażer Szczecin</strong> jest niezależną, nieoficjalną aplikacją
              pasażerską i nie jest powiązana z Zarządem Dróg i Transportu Miejskiego w Szczecinie.
            </p>
            <ul className="list-disc space-y-1 pl-5">
              <li>
                Rozkłady jazdy, pozycje GPS pojazdów i komunikaty:{" "}
                <strong className="text-foreground">ZDiTM Szczecin</strong> (otwarte dane publiczne, licencja CC0 1.0).
              </li>
              <li>
                Podkład mapowy, wyszukiwanie adresów i ścieżki piesze:{" "}
                <strong className="text-foreground">© OpenStreetMap contributors</strong> (ODbL) · Photon (Komoot) ·
                OSRM.
              </li>
              <li>
                Zakup biletów odbywa się wyłącznie w zewnętrznych, oficjalnych aplikacjach operatorów (MKM Szczecin 2.0,
                zbiletem, moBILET, SkyCash, portal SKA). Aplikacja Pasażer nie przetwarza płatności.
              </li>
            </ul>
          </section>

          <section className="space-y-2">
            <h2 className="text-base font-bold text-foreground">5. Bezpieczeństwo i logi techniczne</h2>
            <p>
              Połączenie z aplikacją jest szyfrowane protokołem HTTPS (HSTS). W celu ochrony serwerów przed
              automatycznymi nadużyciami (rate-limiting) adres IP żądania może być przetwarzany chwilowo w pamięci
              operacyjnej serwera bez trwałego zapisywania profili użytkowników.
            </p>
          </section>

          <section className="space-y-2">
            <h2 className="text-base font-bold text-foreground">6. Kontakt i zgłaszanie błędów</h2>
            <p>
              Znalazłeś błąd w rozkładzie, trasowaniu lub interfejsie? Zgłoś go bezpośrednio przez{" "}
              <a
                href="https://github.com/Kubiarek/Pasa-er/issues"
                target="_blank"
                rel="noopener noreferrer"
                className="font-semibold text-(--accent-text) hover:underline"
              >
                GitHub Issues (Pasażer Szczecin)
              </a>
              .
            </p>
          </section>

          <section className="space-y-2 border-t border-(--border-subtle) pt-4">
            <h2 className="text-sm font-bold text-foreground">English summary (App Store / Google Play Review)</h2>
            <p className="text-xs leading-5 text-(--text-secondary)">
              Pasażer Szczecin is an unofficial public transit planner for Szczecin, Poland built on ZDiTM Szczecin open
              data (CC0) and OpenStreetMap. The app requires no account and collects no personal data or analytics.
              Optional device location (GPS) is used solely on demand to find nearby stops and plan routes and is never
              stored on our servers. Saved places, routes, and theme preferences stay locally on the user&apos;s device.
            </p>
          </section>
        </div>
      </main>
    </div>
  );
}
