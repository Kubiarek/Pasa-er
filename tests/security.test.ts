import assert from "node:assert/strict";
import test from "node:test";

import { escapeHtml } from "../src/lib/format";
import { extractClientIp } from "../src/lib/rate-limit";
import {
  generateSafeId,
  isDangerousObjectKey,
  sanitizeCssHexColor,
  sanitizeTextInput,
} from "../src/lib/security";

test("extractClientIp jest odporny na spoofing nagłówka X-Forwarded-For", () => {
  // Atakujący podkłada fałszywy pierwszy wpis 1.2.3.4, a Vercel dopisuje prawdziwe IP na końcu oraz w x-vercel-forwarded-for
  const vercelHeaders = new Headers({
    "x-forwarded-for": "1.2.3.4, 203.0.113.42",
    "x-vercel-forwarded-for": "203.0.113.42",
    "x-real-ip": "203.0.113.42",
  });
  assert.equal(extractClientIp(vercelHeaders), "203.0.113.42");

  // Nawet gdy obecny jest wyłącznie x-forwarded-for, bierzemy OSTATNI (zaufany hop proxy), nie pierwszy od klienta
  const xffOnly = new Headers({
    "x-forwarded-for": "198.51.100.1, 198.51.100.99",
  });
  assert.equal(extractClientIp(xffOnly), "198.51.100.99");

  // Odrzuca złośliwe / przepełnione nagłówki IP (ochrona przed zaśmiecaniem kluczy bucketów)
  const injected = new Headers({
    "x-forwarded-for": "evil<script>alert(1)</script>, ::1",
  });
  assert.equal(extractClientIp(injected), "::1");

  const garbage = new Headers({
    "x-forwarded-for": "not-an-ip-at-all",
  });
  assert.equal(extractClientIp(garbage), "local");
});

test("sanitizeTextInput normalizuje Unicode (NFC), usuwa znaki sterujące i BiDi override oraz ogranicza długość", () => {
  const nfd = "Ko\u0073\u0301ciuszki"; // "Kościuszki" w postaci rozłożonej NFD
  assert.equal(sanitizeTextInput(nfd, 50), "Kościuszki");

  const withBidiAndNull = "Plac\u0000 \u202ERodła\u202C\uFEFF\n";
  assert.equal(sanitizeTextInput(withBidiAndNull, 50), "Plac Rodła");

  assert.equal(sanitizeTextInput("a".repeat(200), 32).length, 32);
  assert.equal(sanitizeTextInput(12345, 32), "");
});

test("isDangerousObjectKey blokuje klucze mogące wywołać Prototype Pollution", () => {
  assert.equal(isDangerousObjectKey("__proto__"), true);
  assert.equal(isDangerousObjectKey("constructor"), true);
  assert.equal(isDangerousObjectKey("PROTOTYPE"), true);
  assert.equal(isDangerousObjectKey("toString"), true);
  assert.equal(isDangerousObjectKey("hasOwnProperty"), true);

  assert.equal(isDangerousObjectKey("trip_12345"), false);
  assert.equal(isDangerousObjectKey("rail:87320"), false);
});

test("sanitizeCssHexColor i escapeHtml chronią szablony HTML/SVG przed wstrzyknięciem", () => {
  assert.equal(sanitizeCssHexColor("#EA580C", "#000000"), "#EA580C");
  assert.equal(sanitizeCssHexColor("#fff", "#000000"), "#fff");
  assert.equal(sanitizeCssHexColor('red;background:url("evil")', "#EA580C"), "#EA580C");
  assert.equal(sanitizeCssHexColor("javascript:alert(1)", "#10B981"), "#10B981");

  assert.equal(
    escapeHtml(`<img src=x onerror="alert('xss')">`),
    "&lt;img src=x onerror=&quot;alert(&#39;xss&#39;)&quot;&gt;",
  );
});

test("generateSafeId generuje nieprzewidywalne, unikalne identyfikatory przez Web Crypto", () => {
  const a = generateSafeId("pin");
  const b = generateSafeId("pin");
  assert.ok(a.startsWith("pin-"));
  assert.ok(b.startsWith("pin-"));
  assert.notEqual(a, b);
});
