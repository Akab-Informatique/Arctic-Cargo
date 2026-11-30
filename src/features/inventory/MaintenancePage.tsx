import { useTranslation } from "react-i18next";
import { MaintenanceSection } from "./MaintenanceParts";
import { PageHeader } from "./shared";

export default function MaintenancePage() {
  const { t } = useTranslation();
  return (
    <>
      <PageHeader title={t("pages.maintenance")} />
      <MaintenanceSection />
    </>
  );
}
