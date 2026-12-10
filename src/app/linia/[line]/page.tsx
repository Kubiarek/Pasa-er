import { SiteHeader } from "@/components/site-header";
import { SmartBackButton } from "@/components/smart-back";
import { LinePanel } from "./line-panel";

export default async function LinePage({ params }: { params: Promise<{ line: string }> }) {
  const { line } = await params;
  return (
    <div className="min-h-screen bg-[#f7f8f6] text-[#14211d]">
      <SiteHeader />
      <main className="mx-auto max-w-6xl px-4 pb-20 pt-5 sm:px-6 lg:px-8">
        <SmartBackButton />
        <LinePanel key={line} line={decodeURIComponent(line)} />
      </main>
    </div>
  );
}
