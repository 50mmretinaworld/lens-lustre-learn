/** This admin's alert choices and the site's automatic hiding, read once for both cards. */
import { useQuery } from "@tanstack/react-query";
import { deskCall, type AlertSettings } from "@/lib/admin/workDesk";

export const useAlertSettings = () =>
  useQuery({ queryKey: ["admin-alert-settings"], queryFn: () => deskCall<AlertSettings>("admin_alert_settings"), staleTime: 60_000 });
