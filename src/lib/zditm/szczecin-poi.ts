/**
 * Zweryfikowany indeks popularnych miejsc, szkół, uczelni, galerii handlowych,
 * szpitali i obiektów sportowych w Szczecinie i aglomeracji.
 * Zapewnia natychmiastowe (0 ms) podpowiedzi dla zapytań typu „SCI”, „Galaxy”,
 * „Kaskada”, „ZUT”, „US”, „Arena”, „Pogoń”, „TME”, „USK 1” — podobnie jak w Jakdojade.
 */

export type SzczecinPoi = {
  id: string;
  label: string;
  subtitle: string;
  category: "school" | "mall" | "hospital" | "landmark" | "sport" | "transport";
  aliases: string[];
  latitude: number;
  longitude: number;
  city: string;
};

export const SZCZECIN_POIS: SzczecinPoi[] = [
  // Szkoły średnie i technika w Szczecinie
  {
    id: "poi-sci",
    label: "Technikum Informatyczne SCI",
    subtitle: "ul. Mazowiecka 13 · Szczecin · szkoła",
    category: "school",
    aliases: ["sci", "szczecinskie centrum informatyczne", "technikum informatyczne sci", "mazowiecka 13"],
    latitude: 53.4328,
    longitude: 14.5529,
    city: "Szczecin",
  },
  {
    id: "poi-tme",
    label: "Technikum Mechaniczno-Energetyczne (TME)",
    subtitle: "ul. Racibora 60/61 · Szczecin · szkoła",
    category: "school",
    aliases: ["tme", "mechanik", "technikum mechaniczno energetyczne", "racibora"],
    latitude: 53.4136,
    longitude: 14.5131,
    city: "Szczecin",
  },
  {
    id: "poi-zsee",
    label: "ZSEE · Technikum Elektryczno-Elektroniczne (Elektryk)",
    subtitle: "ul. Racibora 60 · Szczecin · szkoła",
    category: "school",
    aliases: ["zsee", "elektryk", "technikum elektryczne", "technikum elektroniczne"],
    latitude: 53.4131,
    longitude: 14.5142,
    city: "Szczecin",
  },
  {
    id: "poi-lo1",
    label: "I Liceum Ogólnokształcące (I LO)",
    subtitle: "al. Piastów 12 · Szczecin · szkoła",
    category: "school",
    aliases: ["i lo", "1 lo", "lo 1", "lo1", "jedynka", "maria sklodowska"],
    latitude: 53.4244,
    longitude: 14.5396,
    city: "Szczecin",
  },
  {
    id: "poi-lo2",
    label: "II Liceum Ogólnokształcące (Pobożniak)",
    subtitle: "ul. Henryka Pobożnego 2 · Szczecin · szkoła",
    category: "school",
    aliases: ["ii lo", "2 lo", "lo 2", "lo2", "pobozniak", "dwojka"],
    latitude: 53.4326,
    longitude: 14.5612,
    city: "Szczecin",
  },
  {
    id: "poi-lo5",
    label: "V Liceum Ogólnokształcące (V LO)",
    subtitle: "ul. Ofiar Oświęcimia 14 · Szczecin · szkoła",
    category: "school",
    aliases: ["v lo", "5 lo", "lo 5", "lo5", "piatka"],
    latitude: 53.4383,
    longitude: 14.5582,
    city: "Szczecin",
  },
  {
    id: "poi-lo6",
    label: "VI Liceum Ogólnokształcące (VI LO)",
    subtitle: "ul. Jagiellońska 41 · Szczecin · szkoła",
    category: "school",
    aliases: ["vi lo", "6 lo", "lo 6", "lo6", "szostka"],
    latitude: 53.4281,
    longitude: 14.5442,
    city: "Szczecin",
  },
  {
    id: "poi-lo9",
    label: "IX Liceum Ogólnokształcące (IX LO)",
    subtitle: "pl. Mariacki 1 · Szczecin · szkoła",
    category: "school",
    aliases: ["ix lo", "9 lo", "lo 9", "lo9", "dziewiatka"],
    latitude: 53.4243,
    longitude: 14.5566,
    city: "Szczecin",
  },
  {
    id: "poi-lo13",
    label: "XIII Liceum Ogólnokształcące (XIII LO)",
    subtitle: "ul. Unisławy 26 · Szczecin · szkoła",
    category: "school",
    aliases: ["xiii lo", "13 lo", "lo 13", "lo13", "trzynastka"],
    latitude: 53.4375,
    longitude: 14.5546,
    city: "Szczecin",
  },
  {
    id: "poi-zsb",
    label: "Zespół Szkół Budowlanych (Budowlanka)",
    subtitle: "ul. Unisławy 32 · Szczecin · szkoła",
    category: "school",
    aliases: ["zsb", "budowlanka", "szkola budowlana"],
    latitude: 53.4382,
    longitude: 14.5538,
    city: "Szczecin",
  },
  {
    id: "poi-zss",
    label: "Zespół Szkół Samochodowych (Samochodówka)",
    subtitle: "ul. Klonowica 14 · Szczecin · szkoła",
    category: "school",
    aliases: ["zss", "samochodowka", "szkola samochodowa"],
    latitude: 53.4415,
    longitude: 14.5015,
    city: "Szczecin",
  },

  // Uczelnie wyższe
  {
    id: "poi-zut-wi",
    label: "ZUT · Wydział Informatyki",
    subtitle: "ul. Żołnierska 49 · Szczecin · uczelnia",
    category: "school",
    aliases: ["zut wi", "wi zut", "wydzial informatyki", "zut informatyka", "zolnierska 49"],
    latitude: 53.4472,
    longitude: 14.4922,
    city: "Szczecin",
  },
  {
    id: "poi-zut-glowny",
    label: "ZUT · Rektorat / al. Piastów",
    subtitle: "al. Piastów 17 · Szczecin · uczelnia",
    category: "school",
    aliases: ["zut", "zachodniopomorski uniwersytet technologiczny", "politechnika szczecinska", "piastow 17"],
    latitude: 53.4212,
    longitude: 14.5356,
    city: "Szczecin",
  },
  {
    id: "poi-zut-we",
    label: "ZUT · Wydział Elektryczny",
    subtitle: "ul. Sikorskiego 37 · Szczecin · uczelnia",
    category: "school",
    aliases: ["zut we", "wydzial elektryczny", "sikorskiego 37"],
    latitude: 53.4258,
    longitude: 14.5256,
    city: "Szczecin",
  },
  {
    id: "poi-us-rektorat",
    label: "Uniwersytet Szczeciński (US) · Rektorat",
    subtitle: "al. Papieża Jana Pawła II 22a · Szczecin · uczelnia",
    category: "school",
    aliases: ["us", "uniwersytet szczecinski", "rektorat us"],
    latitude: 53.4337,
    longitude: 14.5499,
    city: "Szczecin",
  },
  {
    id: "poi-us-cukrowa",
    label: "Uniwersytet Szczeciński · Kampus Cukrowa",
    subtitle: "ul. Cukrowa 8 · Szczecin · uczelnia",
    category: "school",
    aliases: ["us cukrowa", "cukrowa 8", "wneiz", "wydzial ekonomii"],
    latitude: 53.3948,
    longitude: 14.4969,
    city: "Szczecin",
  },
  {
    id: "poi-us-mickiewicza",
    label: "Uniwersytet Szczeciński · Kampus Mickiewicza",
    subtitle: "ul. Mickiewicza 64 · Szczecin · uczelnia",
    category: "school",
    aliases: ["us mickiewicza", "mickiewicza 64", "wydzial prawa us"],
    latitude: 53.4342,
    longitude: 14.5236,
    city: "Szczecin",
  },
  {
    id: "poi-pum",
    label: "Pomorski Uniwersytet Medyczny (PUM)",
    subtitle: "ul. Rybacka 1 · Szczecin · uczelnia",
    category: "school",
    aliases: ["pum", "pomorski uniwersytet medyczny", "akademia medyczna"],
    latitude: 53.4227,
    longitude: 14.5582,
    city: "Szczecin",
  },
  {
    id: "poi-pm",
    label: "Politechnika Morska w Szczecinie",
    subtitle: "Wały Chrobrego 1–2 · Szczecin · uczelnia",
    category: "school",
    aliases: ["pm", "politechnika morska", "akademia morska", "am szczecin"],
    latitude: 53.4309,
    longitude: 14.5649,
    city: "Szczecin",
  },

  // Galerie handlowe i duże sklepy
  {
    id: "poi-galaxy",
    label: "CH Galaxy",
    subtitle: "al. Wyzwolenia 18–20 · Szczecin · galeria handlowa",
    category: "mall",
    aliases: ["galaxy", "ch galaxy", "centrum galaxy", "galeria galaxy", "centrum handlowe galaxy"],
    latitude: 53.4337,
    longitude: 14.5561,
    city: "Szczecin",
  },
  {
    id: "poi-kaskada",
    label: "Galeria Kaskada",
    subtitle: "al. Niepodległości 36 · Szczecin · galeria handlowa",
    category: "mall",
    aliases: ["kaskada", "galeria kaskada", "ch kaskada"],
    latitude: 53.4282,
    longitude: 14.5529,
    city: "Szczecin",
  },
  {
    id: "poi-turzyn",
    label: "Galeria Handlowa Turzyn",
    subtitle: "al. Bohaterów Warszawy 42 · Szczecin · galeria",
    category: "mall",
    aliases: ["ch turzyn", "galeria turzyn", "carrefour turzyn"],
    latitude: 53.4257,
    longitude: 14.5293,
    city: "Szczecin",
  },
  {
    id: "poi-ster",
    label: "CH Ster",
    subtitle: "ul. Ku Słońcu 67 · Szczecin · galeria handlowa",
    category: "mall",
    aliases: ["ster", "ch ster", "galeria ster", "castorama ku sloncu"],
    latitude: 53.4214,
    longitude: 14.4888,
    city: "Szczecin",
  },
  {
    id: "poi-outlet",
    label: "Outlet Park Szczecin",
    subtitle: "ul. Andrzeja Struga 42 · Szczecin · Prawobrzeże",
    category: "mall",
    aliases: ["outlet", "outlet park", "outlet szczecin", "helios prawobrzeze"],
    latitude: 53.3771,
    longitude: 14.6634,
    city: "Szczecin",
  },
  {
    id: "poi-molo",
    label: "CH Molo",
    subtitle: "ul. Mieszka I 73 · Szczecin · galeria",
    category: "mall",
    aliases: ["ch molo", "molo", "galeria molo", "media markt mieszka"],
    latitude: 53.4036,
    longitude: 14.5193,
    city: "Szczecin",
  },
  {
    id: "poi-fala",
    label: "CH Fala",
    subtitle: "al. Wyzwolenia 44 · Szczecin · galeria",
    category: "mall",
    aliases: ["ch fala", "fala szczecin"],
    latitude: 53.4375,
    longitude: 14.5568,
    city: "Szczecin",
  },
  {
    id: "poi-auchan-kolbaskowo",
    label: "Auchan Kołbaskowo",
    subtitle: "Ustowo 45 · gm. Kołbaskowo · centrum handlowe",
    category: "mall",
    aliases: ["auchan", "auchan kolbaskowo", "auchan ustowo", "decathlon ustowo"],
    latitude: 53.3853,
    longitude: 14.4885,
    city: "Kołbaskowo",
  },
  {
    id: "poi-ikea",
    label: "IKEA · Punkt Odbioru / Prawobrzeże",
    subtitle: "ul. Struga 31 · Szczecin · sklep",
    category: "mall",
    aliases: ["ikea", "ikea szczecin"],
    latitude: 53.3788,
    longitude: 14.6606,
    city: "Szczecin",
  },

  // Sport, kultura, parki i urzędy
  {
    id: "poi-stadion-pogoni",
    label: "Stadion Miejski im. Floriana Krygiera (Pogoń)",
    subtitle: "ul. Karłowicza 28 · Szczecin · stadion",
    category: "sport",
    aliases: ["stadion", "stadion pogoni", "pogon szczecin", "krygiera", "stadion miejski"],
    latitude: 53.4366,
    longitude: 14.5186,
    city: "Szczecin",
  },
  {
    id: "poi-netto-arena",
    label: "Netto Arena (Arena Szczecin)",
    subtitle: "ul. Szafera 3/5/7 · Szczecin · hala",
    category: "sport",
    aliases: ["netto arena", "arena szczecin", "azoty arena", "szafera"],
    latitude: 53.4525,
    longitude: 14.4969,
    city: "Szczecin",
  },
  {
    id: "poi-floating-arena",
    label: "Floating Arena · SDS",
    subtitle: "ul. Wąska 16 · Szczecin · basen",
    category: "sport",
    aliases: ["floating arena", "sds", "basen sds", "szczecinski dom sportu"],
    latitude: 53.4361,
    longitude: 14.5499,
    city: "Szczecin",
  },
  {
    id: "poi-arkonka",
    label: "Kąpielisko Arkonka",
    subtitle: "ul. Arkońska 30A · Szczecin · rekreacja",
    category: "sport",
    aliases: ["arkonka", "kapielisko arkonka", "basen arkonka"],
    latitude: 53.4622,
    longitude: 14.5112,
    city: "Szczecin",
  },
  {
    id: "poi-waly",
    label: "Wały Chrobrego",
    subtitle: "Wały Chrobrego · Szczecin · Stare Miasto",
    category: "landmark",
    aliases: ["waly chrobrego", "waly", "muzeum narodowe"],
    latitude: 53.4296,
    longitude: 14.5648,
    city: "Szczecin",
  },
  {
    id: "poi-zamek",
    label: "Zamek Książąt Pomorskich",
    subtitle: "ul. Korsarzy 34 · Szczecin · Stare Miasto",
    category: "landmark",
    aliases: ["zamek", "zamek ksiazat pomorskich", "opera na zamku"],
    latitude: 53.4262,
    longitude: 14.5604,
    city: "Szczecin",
  },
  {
    id: "poi-jasne-blonia",
    label: "Jasne Błonia · Urząd Miasta",
    subtitle: "pl. Armii Krajowej 1 · Szczecin",
    category: "landmark",
    aliases: ["jasne blonia", "urzad miasta", "um szczecin", "park kasprowicza"],
    latitude: 53.4384,
    longitude: 14.5419,
    city: "Szczecin",
  },
  {
    id: "poi-filharmonia",
    label: "Filharmonia im. Mieczysława Karłowicza",
    subtitle: "ul. Małopolska 48 · Szczecin · Centrum",
    category: "landmark",
    aliases: ["filharmonia", "filharmonia szczecinska"],
    latitude: 53.4288,
    longitude: 14.5582,
    city: "Szczecin",
  },
  {
    id: "poi-cmentarz-centralny",
    label: "Cmentarz Centralny · Brama Główna",
    subtitle: "ul. Ku Słońcu 125A · Szczecin",
    category: "landmark",
    aliases: ["cmentarz centralny", "brama glowna cmentarz"],
    latitude: 53.4184,
    longitude: 14.5129,
    city: "Szczecin",
  },
  {
    id: "poi-glebokie",
    label: "Kąpielisko Głębokie",
    subtitle: "ul. Kupczyka · Szczecin · Głębokie",
    category: "landmark",
    aliases: ["glebokie", "jezioro glebokie", "kapielisko glebokie"],
    latitude: 53.4706,
    longitude: 14.4847,
    city: "Szczecin",
  },

  // Szpitale
  {
    id: "poi-usk1",
    label: "Szpital USK 1 · Unii Lubelskiej (SPSK 1)",
    subtitle: "ul. Unii Lubelskiej 1 · Szczecin · szpital",
    category: "hospital",
    aliases: ["usk 1", "usk1", "spsk 1", "spsk1", "szpital unii lubelskiej", "szpital kliniczny 1"],
    latitude: 53.4426,
    longitude: 14.5103,
    city: "Szczecin",
  },
  {
    id: "poi-usk2",
    label: "Szpital USK 2 · Pomorzany (SPSK 2)",
    subtitle: "al. Powstańców Wielkopolskich 72 · Szczecin · szpital",
    category: "hospital",
    aliases: ["usk 2", "usk2", "spsk 2", "spsk2", "szpital pomorzany", "szpital kliniczny 2"],
    latitude: 53.4048,
    longitude: 14.5313,
    city: "Szczecin",
  },
  {
    id: "poi-szpital-arkonska",
    label: "Szpital Wojewódzki · Arkońska",
    subtitle: "ul. Arkońska 4 · Szczecin · szpital",
    category: "hospital",
    aliases: ["szpital arkonska", "szpital wojewodzki", "spwsz"],
    latitude: 53.4519,
    longitude: 14.5318,
    city: "Szczecin",
  },
  {
    id: "poi-szpital-zdroje",
    label: "Szpital „Zdroje” (Dziecięcy / Prawobrzeże)",
    subtitle: "ul. Mączna 4 · Szczecin · Zdroje",
    category: "hospital",
    aliases: ["szpital zdroje", "szpital dzieciecy", "maczna 4"],
    latitude: 53.3765,
    longitude: 14.6305,
    city: "Szczecin",
  },

  // Węzły transportowe
  {
    id: "poi-pks",
    label: "Dworzec Autobusowy PKS Szczecin",
    subtitle: "pl. Grodnicki 1 · Szczecin · przy Dworcu Głównym",
    category: "transport",
    aliases: ["pks", "dworzec pks", "dworzec autobusowy", "flixbus szczecin"],
    latitude: 53.4176,
    longitude: 14.5471,
    city: "Szczecin",
  },
];

function normalizePoi(v: string): string {
  return v
    .trim()
    .toLocaleLowerCase("pl-PL")
    .replace(/ł/g, "l")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");
}

/**
 * Błyskawiczne dopasowanie popularnych miejsc Szczecina (0 ms).
 */
export function searchSzczecinPois(query: string): SzczecinPoi[] {
  const qNorm = normalizePoi(query);
  if (qNorm.length < 2) return [];
  const tokens = qNorm.split(/\s+/).filter(Boolean);

  const scored: { poi: SzczecinPoi; score: number }[] = [];
  for (const poi of SZCZECIN_POIS) {
    const normLabel = normalizePoi(poi.label);
    const normSub = normalizePoi(poi.subtitle);
    const normAliases = poi.aliases.map(normalizePoi);

    // 0 = dokładny alias (np. "sci", "galaxy", "kaskada", "tme", "zut")
    if (normAliases.includes(qNorm) || normLabel === qNorm) {
      scored.push({ poi, score: 0 });
      continue;
    }
    // 1 = alias lub nazwa zaczyna się od zapytania
    if (normAliases.some((a) => a.startsWith(qNorm)) || normLabel.startsWith(qNorm)) {
      scored.push({ poi, score: 1 });
      continue;
    }
    // 2 = wszystkie słowa występują w nazwie/aliasach/adresie
    const haystack = `${normLabel} ${normSub} ${normAliases.join(" ")}`;
    if (tokens.every((t) => haystack.includes(t))) {
      scored.push({ poi, score: 2 });
    }
  }

  return scored
    .sort((a, b) => a.score - b.score || a.poi.label.localeCompare(b.poi.label, "pl-PL"))
    .slice(0, 5)
    .map((s) => s.poi);
}
