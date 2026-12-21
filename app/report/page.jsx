"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import SalesSummary from "@/components/orderManager/SalesSummary";
import { useActiveOperator } from "@/components/context/ActiveOperatorContext";
import { useMenuContext } from "@/components/context/MenuContext";
import { getPosHomePath } from "@/lib/pos/posConfig";
import { canViewReports } from "@/lib/staff/staffRoles";

export default function ReportPage() {
  const router = useRouter();
  const { menuConfig, dataLoaded } = useMenuContext();
  const { activeOperator, hydrated: operatorHydrated } = useActiveOperator();
  const canSeeReports =
    dataLoaded && operatorHydrated && canViewReports(activeOperator);

  useEffect(() => {
    if (!dataLoaded || !operatorHydrated) return;
    if (canSeeReports) return;
    const homePath = menuConfig?.posEnabled ? getPosHomePath(menuConfig) : "/";
    router.replace(homePath);
  }, [
    canSeeReports,
    dataLoaded,
    menuConfig,
    operatorHydrated,
    router,
  ]);

  if (!dataLoaded || !operatorHydrated) {
    return (
      <div className="flex min-h-[100dvh] items-center justify-center bg-white">
        <div className="h-8 w-8 animate-spin rounded-full border-4 border-brand_accent/30 border-t-brand_accent" />
      </div>
    );
  }

  if (!canSeeReports) return null;

  return <SalesSummary />;
}
