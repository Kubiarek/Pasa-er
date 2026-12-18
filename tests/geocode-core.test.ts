import assert from "node:assert/strict";
import test from "node:test";

import {
  compactGeocodeText,
  formatArcgisCandidate,
  formatGooglePlace,
  formatTomTomResult,
  mergeAndRankGeocodeResults,
  normalizeGeocodeText,
  type ScoredGeocodeCandidate,
} from "../src/lib/zditm/geocode-core";

test("normalizacja i wersja kompaktowa dopasowują apostrofy, polskie znaki i spacje (barber shop ↔ barbershop)", () => {
  assert.equal(normalizeGeocodeText("McDonald's"), "mcdonalds");
  assert.equal(normalizeGeocodeText("Żabka · ul. Małkowskiego 4"), "zabka ul malkowskiego 4");
  assert.equal(compactGeocodeText("Top Boy Barber Shop"), compactGeocodeText("Top boy barbershop"));
});

test("formatArcgisCandidate formatuje POI w Szczecinie i odrzuca ogólny fallback miasta", () => {
  const poi = formatArcgisCandidate(
    {
      score: 100,
      location: { x: 14.542399, y: 53.427487 },
      attributes: {
        Addr_type: "POI",
        Type: "Beauty Salon",
        PlaceName: "Master Barbershop",
        StAddr: "ulica Andrzeja Małkowskiego 25",
        City: "Szczecin",
      },
    },
    "master barbershop",
  );
  assert.ok(poi);
  assert.equal(poi.label, "Master Barbershop");
  assert.equal(poi.subtitle, "ul. Andrzeja Małkowskiego 25 · Szczecin · salon / barber");
  assert.equal(poi.isPoi, true);

  // Ogólny fallback miasta Szczecin dla zapytania o firmę musi zostać odrzucony
  const cityNoise = formatArcgisCandidate(
    {
      score: 82.8,
      location: { x: 14.5508, y: 53.4251 },
      attributes: {
        Addr_type: "Locality",
        Type: "City",
        PlaceName: "Szczecin",
        City: "Szczecin",
      },
    },
    "Top Boy Szczecin",
  );
  assert.equal(cityNoise, null);

  // Obiekt spoza aglomeracji Szczecin musi zostać odrzucony
  const warsaw = formatArcgisCandidate(
    {
      score: 100,
      location: { x: 21.0122, y: 52.2297 },
      attributes: { Addr_type: "POI", Type: "Beauty Salon", PlaceName: "Top Boy", City: "Warszawa" },
    },
    "Top Boy",
  );
  assert.equal(warsaw, null);
});

test("formatGooglePlace i formatTomTomResult poprawnie parsują komercyjne POI w Szczecinie", () => {
  const google = formatGooglePlace({
    displayName: { text: "Top boy barbershop" },
    shortFormattedAddress: "Andrzeja Małkowskiego 4, 70-304 Szczecin, Polska",
    location: { latitude: 53.42738, longitude: 14.5436 },
    primaryTypeDisplayName: { text: "Salon fryzjerski" },
  });
  assert.ok(google);
  assert.equal(google.label, "Top boy barbershop");
  assert.equal(google.city, "Szczecin");
  assert.equal(google.isPoi, true);
  assert.match(google.subtitle, /Andrzeja Małkowskiego 4/);

  const tomtom = formatTomTomResult({
    type: "POI",
    score: 9.8,
    poi: { name: "Top Boy Barber Shop", categories: ["barber"] },
    address: { streetName: "Andrzeja Małkowskiego", streetNumber: "4", municipality: "Szczecin" },
    position: { lat: 53.42738, lon: 14.5436 },
  });
  assert.ok(tomtom);
  assert.equal(tomtom.label, "Top Boy Barber Shop");
  assert.equal(tomtom.isPoi, true);
  assert.match(tomtom.subtitle, /Andrzeja Małkowskiego 4/);
});

test("mergeAndRankGeocodeResults odrzuca przypadkowego 'Barber' przy zapytaniu 'top boy barber shop' i zachowuje trafienie Google", () => {
  const candidates: ScoredGeocodeCandidate[] = [
    {
      label: "Barber",
      subtitle: "ul. Władysława Sikorskiego 12 · Szczecin · salon / barber",
      city: "Szczecin",
      latitude: 53.4251,
      longitude: 14.5332,
      isPoi: true,
      provider: "arcgis",
      providerScore: 77.5,
    },
    {
      label: "Top boy barbershop",
      subtitle: "Andrzeja Małkowskiego 4 · Szczecin · salon fryzjerski",
      city: "Szczecin",
      latitude: 53.42738,
      longitude: 14.5436,
      isPoi: true,
      provider: "google",
    },
  ];

  // Bez wyniku Google losowy „Barber” nie może zaśmiecać wyników dla „top boy barber shop”
  const withoutGoogle = mergeAndRankGeocodeResults([candidates[0]], "top boy barber shop");
  assert.equal(withoutGoogle.length, 0);

  // Z wynikiem Google „Top boy barbershop” trafia na 1. miejsce mimo braku spacji w „barbershop”
  const withGoogle = mergeAndRankGeocodeResults(candidates, "top boy barber shop");
  assert.equal(withGoogle.length, 1);
  assert.equal(withGoogle[0].label, "Top boy barbershop");

  // Gdy użytkownik szuka po prostu „barber”, obiekt „Barber” zostaje normalnie zwrócony
  const genericBarber = mergeAndRankGeocodeResults([candidates[0]], "barber");
  assert.equal(genericBarber.length, 1);
});

test("mergeAndRankGeocodeResults deduplikuje ten sam lokal z różnych źródeł (ArcGIS + Photon) i sortuje po bliskości użytkownika", () => {
  const candidates: ScoredGeocodeCandidate[] = [
    {
      label: "Red Cut Barbershop",
      subtitle: "ul. Księcia Bogusława X 13 · Szczecin · salon / barber",
      city: "Szczecin",
      latitude: 53.42771,
      longitude: 14.54311,
      isPoi: true,
      provider: "arcgis",
    },
    {
      label: "Red Cut Barbershop",
      subtitle: "Księcia Bogusława X · Szczecin",
      city: "Szczecin",
      latitude: 53.42769,
      longitude: 14.54311,
      isPoi: true,
      provider: "photon",
    },
  ];

  const merged = mergeAndRankGeocodeResults(candidates, "red cut");
  assert.equal(merged.length, 1);
  assert.match(merged[0].subtitle, /salon \/ barber/);

  // Dwie różne Żabki — bliższa pozycji użytkownika wygrywa
  const zabki: ScoredGeocodeCandidate[] = [
    {
      label: "Żabka",
      subtitle: "ul. Struga 10 · Szczecin · sklep",
      city: "Szczecin",
      latitude: 53.379,
      longitude: 14.66,
      isPoi: true,
      provider: "arcgis",
    },
    {
      label: "Żabka",
      subtitle: "ul. Andrzeja Małkowskiego 27 · Szczecin · sklep",
      city: "Szczecin",
      latitude: 53.42719,
      longitude: 14.54336,
      isPoi: true,
      provider: "arcgis",
    },
  ];

  const nearPrawobrzeze = mergeAndRankGeocodeResults(zabki, "zabka", {
    biasLat: 53.38,
    biasLon: 14.66,
  });
  assert.equal(nearPrawobrzeze.length, 2);
  assert.match(nearPrawobrzeze[0].subtitle, /Struga 10/);
});
