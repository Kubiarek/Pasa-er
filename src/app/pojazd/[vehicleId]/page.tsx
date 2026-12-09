import { SiteHeader } from "@/components/site-header";
import { VehiclePanel } from "./vehicle-panel";

export default async function VehiclePage({ params }: { params: Promise<{ vehicleId: string }> }) {
  const { vehicleId } = await params;
  return (
    <div className="min-h-screen bg-[#f7f8f6] text-[#14211d]">
      <SiteHeader />
      <main className="mx-auto max-w-6xl px-4 pb-20 pt-6 sm:px-6 lg:px-8">
        <VehiclePanel vehicleId={vehicleId} />
      </main>
    </div>
  );
}
