"use client";

import Link from "next/link";
import { AlertTriangle, Compass, RefreshCw } from "lucide-react";

export default function GlobalError({
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-background px-4 text-foreground">
      <div className="w-full max-w-md rounded-2xl border border-(--border-subtle) bg-(--bg-card) p-6 text-center">
        <span className="mx-auto flex size-11 items-center justify-center rounded-xl bg-(--danger-soft) text-(--danger-text)">
          <AlertTriangle className="size-5" strokeWidth={2} />
        </span>
        <h1 className="mt-4 text-lg font-bold tracking-tight text-foreground">
          Coś poszło nie tak
        </h1>
        <p className="mt-1.5 text-sm leading-6 text-(--text-secondary)">
          Wystąpił chwilowy błąd podczas wczytywania widoku. Odśwież widok albo wróć do planera.
        </p>
        <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5">
          <button
            type="button"
            onClick={reset}
            className="inline-flex items-center gap-1.5 rounded-xl bg-(--accent) px-4 py-2.5 text-xs font-semibold text-white transition hover:bg-(--accent-hover)"
          >
            <RefreshCw className="size-3.5" strokeWidth={2} />
            <span>Spróbuj ponownie</span>
          </button>
          <Link
            href="/"
            className="inline-flex items-center gap-1.5 rounded-xl border border-(--border-subtle) bg-(--bg-elevated) px-4 py-2.5 text-xs font-semibold text-foreground transition hover:border-(--border-strong)"
          >
            <Compass className="size-3.5" strokeWidth={2} />
            <span>Wróć do planera</span>
          </Link>
        </div>
      </div>
    </div>
  );
}
