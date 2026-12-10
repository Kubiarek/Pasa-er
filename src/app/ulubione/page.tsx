import { SiteHeader } from "@/components/site-header";
import { FavoritesManager } from "./favorites-manager";

export default function FavoritesPage() {
  return (
    <div className="flex min-h-screen flex-col bg-[#f7f8f6] text-[#14211d]">
      <SiteHeader />
      <main className="mx-auto w-full max-w-5xl flex-1 px-4 pb-12 pt-5 sm:px-6 sm:pt-8 lg:px-8">
        <div className="mb-5">
          <h1 className="text-2xl font-bold tracking-[-0.035em] text-[#14211d] sm:text-3xl">
            ★ Ulubione przystanki
          </h1>
          <p className="mt-1 text-xs text-[#56665f] sm:text-sm">
            Przypnij swoje codzienne słupki, żeby mieć pod ręką realne odjazdy na żywo oraz szybki wybór w planerze.
          </p>
        </div>
        <FavoritesManager />
      </main>
    </div>
  );
}
