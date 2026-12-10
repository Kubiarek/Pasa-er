import { SiteHeader } from "@/components/site-header";
import { SmartBackButton } from "@/components/smart-back";
import { LinePanel } from "./line-panel";

export default async function LinePage({ params }: { params: Promise<{ line: string }> }) {
  const { line } = await params;
  return (
    <div className="min-h-screen bg-[var(--bg-app)] text-[var(--text-primary)]">
      <SiteHeader />
      <main className="mx-auto max-w-6xl px-3 pb-24 pt-4 sm:px-6 lg:px-8">
        <SmartBackButton />
        <LinePanel key={line} line={decodeURIComponent(line)} />
      </main>
    </div>
  );
}
