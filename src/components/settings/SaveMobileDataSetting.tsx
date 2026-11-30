/**
 * Photo plan U4 · the member's "Save mobile data" switch (Owner decision 6).
 * Shown only with switch `photo_set_v2` on (OFF ⇒ renders nothing, the
 * settings page is exactly today's). Kept on this device — see lib/dataSaver.
 * Drawn as one SettingsToggleRow (the shared compact settings row).
 */
import { useSyncExternalStore } from "react";
import { Signal } from "lucide-react";
import { usePhotoSetV2 } from "@/hooks/core/usePhotoSetV2";
import { getSaveMobileData, setSaveMobileData, subscribeDataSaver } from "@/lib/dataSaver";
import { SettingsToggleRow } from "@/components/settings/SettingsSection";

export function SaveMobileDataSetting() {
  const on = usePhotoSetV2();
  const checked = useSyncExternalStore(subscribeDataSaver, getSaveMobileData, getSaveMobileData);
  if (!on) return null;
  return (
    <SettingsToggleRow
      icon={Signal}
      title="Save mobile data"
      hint="On mobile data, photos load one size smaller and videos start in low quality. On Wi-Fi nothing changes. On a phone that cannot tell Wi-Fi from mobile data, it always saves. This setting is kept on this device."
      checked={checked}
      onChange={setSaveMobileData}
    />
  );
}
