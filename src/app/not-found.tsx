import Link from "next/link";
import { Compass, MapPinOff } from "lucide-react";

import { SiteHeader } from "@/components/site-header";

export default function NotFound() {
  return (
    <div className="flex min-h-screen flex-col bg-background text-foreground">
      <SiteHeader />
      <main className="mx-auto flex w-full max-w-md flex-1 flex-col items-center justify-center px-4 pb-24 text-center">
        <div className="w-full rounded-2xl border border-(--border-subtle) bg-(--bg-card) p-6">
          <span className="mx-auto flex size-11 items-center justify-center rounded-xl bg-(--accent-soft) text-(--accent-text)">
            <MapPinOff className="size-5" strokeWidth={2} />
          </span>
          <h1 className="mt-4 text-lg font-bold tracking-tight text-foreground">
            Nie znaleziono strony
          </h1>
          <p className="mt-1.5 text-sm leading-6 text-(--text-secondary)">
            Ten przystanek, linia lub adres nie istnieje w bieżącym rozkładzie ZDiTM Szczecin.
          </p>
          <Link
            href="/"
            className="mt-5 inline-flex items-center gap-1.5 rounded-xl bg-(--accent) px-4 py-2.5 text-xs font-semibold text-white transition hover:bg-(--accent-hover)"
          >
            <Compass className="size-3.5" strokeWidth={2} />
            <span>Wróć do planera</span>
          </Link>
        </div>
      </main>
    </div>
  );
}
