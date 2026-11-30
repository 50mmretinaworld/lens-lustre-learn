/**
 * Dashboard → Settings: the ONE home of the member's app + privacy preferences
 * (Owner 30 Nov 2026: "show whatever need to show, don't show irrelevant matters while showing same in other
 * links"). These lived inside Edit Profile; Edit Profile now holds only what other people see about you.
 *
 *  Preferences – language (the ONLY place the app language is changed: account setting, follows the member across
 *                devices; owner rule 2026-07-28: no navbar/home-page language switcher), notifications, videos saved
 *                for no internet (S7b-6), save mobile data (photo plan U4).
 *  Privacy     – hide from search engines (SOW §5.2), hide active status (P1 §1), hide read receipts.
 *
 * Each switch saves at once. privacy_settings is a JSON column shared with Edit Profile, so a change re-reads the
 * stored object and writes it back with only its own key changed — never a stale copy.
 */
import { useEffect, useState } from "react";
import { Bell, CheckCheck, CloudOff, EyeOff, Globe, Lock, Search, SlidersHorizontal } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useUpdateProfile } from "@/hooks/profile/useProfileMutations";
import { setOwnActiveStatusVisible } from "@/lib/presence/online";
import { useI18n, useT } from "@/i18n/I18nContext";
import { LANGS } from "@/i18n/translations";
import { SaveMobileDataSetting } from "@/components/settings/SaveMobileDataSetting";
import { SettingsLinkRow, SettingsSection, SettingsToggleRow, chipCls } from "@/components/settings/SettingsSection";

type PrivacyKey = "active_status" | "read_receipts";

/** Your account → Preferences: language, notifications, offline videos, mobile data. */
export function PreferencesSettings() {
  const t = useT();
  const { lang, setLang } = useI18n();
  return (
      <SettingsSection icon={SlidersHorizontal} title="Preferences">
        <div className="px-4 py-2.5">
          <div className="flex items-center gap-3">
            <Globe className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
            <span className="text-sm text-foreground">{t("profile_language", "Language")}</span>
          </div>
          <div className="mt-2 flex flex-wrap gap-1.5 pl-7">
            {LANGS.map((l) => (
              <button
                key={l.code}
                type="button"
                onClick={() => setLang(l.code)}
                aria-pressed={lang === l.code}
                className={chipCls(lang === l.code)}
              >
                {l.label}
              </button>
            ))}
          </div>
        </div>
        <SettingsLinkRow icon={Bell} to="/settings/notifications" title="Notifications" hint="Choose what you are told about" />
        <SettingsLinkRow icon={CloudOff} to="/settings/offline" title="Saved for no internet" hint="Videos saved on this phone" />
        <SaveMobileDataSetting />
      </SettingsSection>
  );
}

/** Your account → Privacy & security: the three privacy switches. */
export function PrivacySettings({ userId }: { userId: string }) {
  const updateProfile = useUpdateProfile();
  const [indexingDisabled, setIndexingDisabled] = useState(false);
  const [hideActiveStatus, setHideActiveStatus] = useState(false);
  const [hideReadReceipts, setHideReadReceipts] = useState(false);

  useEffect(() => {
    let alive = true;
    supabase
      .from("profiles")
      .select("privacy_settings, indexing_disabled")
      .eq("id", userId)
      .maybeSingle()
      .then(({ data }) => {
        if (!alive || !data) return;
        const ps = (data.privacy_settings ?? {}) as Record<string, string>;
        setIndexingDisabled(Boolean(data.indexing_disabled));
        setHideActiveStatus(ps.active_status === "off");
        setHideReadReceipts(ps.read_receipts === "off");
      });
    return () => { alive = false; };
  }, [userId]);

  const savePrivacyKey = async (key: PrivacyKey, hidden: boolean) => {
    const { data } = await supabase.from("profiles").select("privacy_settings").eq("id", userId).maybeSingle();
    const current = (data?.privacy_settings ?? {}) as Record<string, string>;
    await updateProfile.mutateAsync({ privacy_settings: { ...current, [key]: hidden ? "off" : "on" } });
  };

  return (
    <>
      <SettingsSection icon={Lock} title="Privacy">
        <SettingsToggleRow
          icon={Search}
          title="Hide my profile from search engines"
          hint="Not shown in Google, Bing or other search results. Old listings can take a few weeks to go."
          checked={indexingDisabled}
          onChange={(v) => {
            setIndexingDisabled(v);
            updateProfile.mutate({ indexing_disabled: v });
          }}
        />
        <SettingsToggleRow
          icon={EyeOff}
          title="Hide when I'm active"
          hint={`Others won't see the green "online" dot on your photo.`}
          checked={hideActiveStatus}
          onChange={(v) => {
            setHideActiveStatus(v);
            /* P1 §1 PRIVACY: the presence channel is told in the same gesture — hiding must untrack() NOW. */
            setOwnActiveStatusVisible(!v);
            void savePrivacyKey("active_status", v);
          }}
        />
        <SettingsToggleRow
          icon={CheckCheck}
          title="Hide read receipts in messages"
          hint={`People won't see the blue "read" tick. They still see it was delivered.`}
          checked={hideReadReceipts}
          onChange={(v) => {
            setHideReadReceipts(v);
            void savePrivacyKey("read_receipts", v);
          }}
          testId="hide-read-receipts"
        />
      </SettingsSection>
    </>
  );
}
