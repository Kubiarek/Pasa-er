# Rejestr źródeł danych

Ten dokument jest częścią jakości produktu. Każdy nowy przewoźnik lub miasto
otrzymuje wpis z właścicielem danych, licencją, formatem, częstotliwością i
zasadami bezpiecznego pobierania.

## ZDiTM Szczecin

- Właściciel: Zarząd Dróg i Transportu Miejskiego w Szczecinie.
- Dokumentacja: <https://www.zditm.szczecin.pl/pl/zditm/dla-programistow/gtfs>
- Licencja: CC0 1.0; wykorzystanie nie wymaga zgłoszenia.
- Dane statyczne: GTFS (`gtfs.zip`): przystanki, linie, kursy i geometria tras.
- Dane czasu rzeczywistego: GTFS-Realtime (Protocol Buffers): aktualizacje kursów,
  pozycje pojazdów i alerty.
- Dodatkowo: oficjalne API pojazdów w JSON.

### Zasady integracji

1. Dane są pobierane przez nasz serwer, nigdy osobno przez każdą przeglądarkę.
2. Duży plik GTFS sprawdzamy nagłówkami `ETag` albo `Last-Modified` przed pobraniem.
3. Przy żądaniach ustawiamy identyfikujący `User-Agent` z nazwą produktu i adresem.
4. Przy informacji czasu rzeczywistego zapisujemy moment pobrania i pokazujemy go
   użytkownikowi. Brak świeżych danych oznaczamy jako brak danych, nie jako punktualność.
5. W interfejsie podajemy atrybucję: „Dane: ZDiTM Szczecin”.
