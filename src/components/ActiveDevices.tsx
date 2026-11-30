import { Button } from "@/components/ui/button";
import { useState } from "react";
import { Monitor, Smartphone, Tablet, LogOut, Loader2, Clock, Shield } from "lucide-react";
import { useUserDevices, useRemoveDevice, type UserDevice } from "@/hooks/profile/useUserDevices";
import { supabase } from "@/integrations/supabase/client";
import { useNavigate } from "react-router-dom";
import { toast } from "@/hooks/core/use-toast";
import { formatDistanceToNow } from "date-fns";
import { declareSignOut } from "@/lib/sessionLossRecorder";

const bodyFont = { fontFamily: "var(--font-body)" };

function DeviceIcon({ type }: { type: string | null }) {
  if (type === "mobile") return <Smartphone className="h-8 w-8 text-primary" />;
  if (type === "tablet") return <Tablet className="h-8 w-8 text-primary" />;
  return <Monitor className="h-8 w-8 text-primary" />;
}

function DeviceCard({
  device,
  onRemove,
  removing,
}: {
  device: UserDevice;
  onRemove: () => void;
  removing: boolean;
}) {
  const lastActive = formatDistanceToNow(new Date(device.last_active_at), { addSuffix: true });
  const firstSeen = formatDistanceToNow(new Date(device.created_at), { addSuffix: true });

  return (
    <div
      className={`border rounded-md p-4 flex items-start gap-4 transition-colors ${
        device.is_current
          ? "border-primary/50 bg-primary/5"
          : "border-border bg-muted/10 hover:border-border/80"
      }`}
    >
      <div className="flex-shrink-0 mt-0.5">
        <DeviceIcon type={device.device_type} />
      </div>
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-2 mb-1">
          <span className="text-sm font-medium text-foreground truncate" style={bodyFont}>
            {device.browser || "Unknown Browser"}
          </span>
          {device.is_current && (
            <span
              className="text-[10px] font-medium px-1.5 py-0.5 bg-primary/15 text-primary border border-primary/30 rounded-md"
             
            >
              This Device
            </span>
          )}
        </div>
        <p className="text-xs text-muted-foreground" style={bodyFont}>
          {device.os || "Unknown OS"} · {device.device_type || "desktop"}
        </p>
        <div className="flex items-center gap-3 mt-1.5">
          <span className="text-[10px] text-muted-foreground/70 flex items-center gap-1" style={bodyFont}>
            <Clock className="h-2.5 w-2.5" /> Last active {lastActive}
          </span>
        </div>
        <span className="text-[11px] text-muted-foreground/50" style={bodyFont}>
          First seen {firstSeen}
        </span>
      </div>
      {!device.is_current && (
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={onRemove}
          disabled={removing}
          className="h-8 shrink-0 border-destructive/40 text-destructive hover:bg-destructive/10 hover:text-destructive"
        >
          {removing ? <Loader2 className="animate-spin" /> : <LogOut />}
          Remove
        </Button>
      )}
    </div>
  );
}

export default function ActiveDevices({ userId }: { userId: string }) {
  const { data: devices, isLoading } = useUserDevices(userId);
  const removeMutation = useRemoveDevice();
  const [signingOutAll, setSigningOutAll] = useState(false);
  const navigate = useNavigate();

  const handleSignOutAll = async () => {
    setSigningOutAll(true);
    try {
      // Remove all device records except current
      const currentDevice = devices?.find((d) => d.is_current);
      if (devices) {
        for (const d of devices) {
          if (!d.is_current) {
            await (supabase.from("user_devices" as any).delete().eq("id", d.id) as any);
          }
        }
      }
      // Global sign out
      // Declared: the member chose to sign out everywhere. Anything the
      // recorder sees UNdeclared is the random sign-out being hunted.
      declareSignOut("sign_out_everywhere", "ActiveDevices");
      await supabase.auth.signOut({ scope: "global" });
      navigate("/login", { replace: true });
    } catch {
      toast({ title: "Failed to sign out", variant: "destructive" });
      setSigningOutAll(false);
    }
  };

  if (isLoading) {
    return (
      <div className="rounded-xl border border-border bg-card p-4">
        <span className="text-[15px] font-semibold text-foreground block mb-3">
          <Shield className="h-3 w-3 inline mr-1.5" />Active Devices
        </span>
        <div className="flex items-center justify-center py-6">
          <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />
        </div>
      </div>
    );
  }

  return (
    <div className="rounded-xl border border-border bg-card p-4">
      <div className="flex items-center justify-between mb-3">
        <span className="text-[15px] font-semibold text-foreground flex items-center gap-1.5">
          <Shield className="h-3 w-3" />Active Devices
        </span>
        {devices && devices.length > 1 && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={handleSignOutAll}
            disabled={signingOutAll}
            className="h-8 border-destructive/40 text-destructive hover:bg-destructive/10 hover:text-destructive"
          >
            {signingOutAll ? <Loader2 className="animate-spin" /> : <LogOut />}
            Sign out other devices
          </Button>
        )}
      </div>

      <p className="text-[10px] text-muted-foreground/70 mb-4" style={bodyFont}>
        These are the devices that have signed into your account. Remove any you don't recognize.
      </p>

      {!devices || devices.length === 0 ? (
        <p className="text-xs text-muted-foreground text-center py-4" style={bodyFont}>
          No device records found. Sign in again to start tracking.
        </p>
      ) : (
        <div className="space-y-2">
          {/* Current device first */}
          {devices
            .sort((a, b) => (a.is_current ? -1 : b.is_current ? 1 : 0))
            .map((device) => (
              <DeviceCard
                key={device.id}
                device={device}
                onRemove={() => removeMutation.mutate(device.id)}
                removing={removeMutation.isPending}
              />
            ))}
        </div>
      )}
    </div>
  );
}
