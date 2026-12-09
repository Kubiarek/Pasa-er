# Pasażer — komunikacja miejska Szczecin

Aplikacja pasażerska dla komunikacji miejskiej w Szczecinie, oparta na oficjalnych, otwartych danych **ZDiTM Szczecin** (licencja CC0 1.0).

## Funkcje

- **Mapa na żywo (`/na-zywo`)** — pozycje GPS autobusów i tramwajów odświeżane co 10 s, filtrowanie po linii i typie pojazdu, warstwa przystanków.
- **Karta pojazdu (`/pojazd/[vehicleId]`)** — aktualna lokalizacja, model, niskopodłogowość, przewoźnik, następny przystanek i punktualność.
- **Tablica odjazdów przystanku (`/przystanek/[stopId]`)** — rzeczywiste czasy odjazdów z GTFS-Realtime (z opóźnieniami, przyspieszeniami i odwołaniami) oraz podgląd na jutro.
- **Rozkład i mapa linii (`/linia/[line]`)** — wybór kierunku, dokładna trasa wybranego wariantu na mapie, pojazdy na żywo i odjazdy wybranej linii.
- **Planer podróży (`/plan`)** — wyszukiwanie połączeń bezpośrednich i z przesiadką (w tym przesiadki piesze do 250 m między sąsiednimi słupkami), wyszukiwanie adresów OpenStreetMap i lokalizacja GPS.

## Jak działają dane ZDiTM

- **Dane na żywo** (pozycje pojazdów z `/api/v2/vehicles` oraz opóźnienia z `gtfs-rt-trips.pb`) pobierane są automatycznie przez serwer co ~10 s (z krótkim cache 8 s).
- **Statyczny rozkład jazdy (`gtfs.zip`)** jest przechowywany w lokalnej bazie PostgreSQL i **automatycznie synchronizowany w tle** po starcie serwera oraz co 6 godzin (`src/instrumentation.ts` → `src/lib/zditm/auto-sync.ts`) przy użyciu nagłówków `ETag` / `Last-Modified`. W dowolnym momencie możesz też wymusić import ręcznie.

## Uruchomienie lokalne

1. Zainstaluj zależności i skonfiguruj plik `.env` na podstawie `.env.example`:
   ```bash
   npm install
   cp .env.example .env
   ```
2. Uruchom lokalny serwer **PostgreSQL**, wygeneruj klienta Prismy i uruchom migracje:
   ```bash
   npm run db:generate
   npm run db:migrate
   ```
3. (Opcjonalnie — przy pierwszym uruchomieniu automatyczny sync w tle również pobierze dane, ale ręcznie zobaczysz pełny log od razu):
   ```bash
   npm run gtfs:import-network
   ```
4. Uruchom serwer deweloperski:
   ```bash
   npm run dev
   ```
   Aplikacja będzie dostępna pod adresem `http://localhost:3000`.

> **Wskazówka dla Windows PowerShell:** jeśli PowerShell blokuje skrypty `.ps1`, użyj `npm.cmd` zamiast `npm` (np. `npm.cmd run dev`).

## Komendy

- `npm run dev` — serwer deweloperski
- `npm run build` — budowanie wersji produkcyjnej
- `npm run lint` — sprawdzanie kodu ESLintem
- `npm run db:generate` — generowanie klienta Prisma
- `npm run db:migrate` — migracje bazy PostgreSQL
- `npm run db:studio` — podgląd bazy danych w przeglądarce
- `npm run gtfs:import-network` — ręczny (wymuszony) import statycznego rozkładu GTFS ZDiTM

## Źródło danych

Dane: Zarząd Dróg i Transportu Miejskiego w Szczecinie (CC0 1.0) oraz OpenStreetMap / Nominatim. Szczegóły integracji w [docs/data-sources.md](docs/data-sources.md).
