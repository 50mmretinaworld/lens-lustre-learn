import { Link, useNavigate } from "react-router-dom";
import { changeRefusalMessage, windowRefusalDate } from "@/lib/customUrlChangeWindow";
import { validateCustomUrlValue } from "@/lib/customUrlRules";
import { SITE_DISPLAY_HOST } from "@/lib/env";
import { publicUrl } from "@/lib/publicUrl";
import { ArrowLeft, Camera, CheckCircle2, Facebook, Instagram, Globe, Loader2, Save, User, X, AlertCircle, ExternalLink, Twitter, Youtube, CloudOff, Cloud, CalendarIcon } from "lucide-react";
import ProfileCompletionBar from "@/components/ProfileCompletionBar";
import { DEFAULT_PRIVACY, PrivacyChoice, PrivacyIcon, type PrivacyLevel } from "@/components/PrivacyToggle";
import { COUNTRIES } from "@/lib/profileCompletion";
import { getCountries, getStatesForCountry, getCitiesForState } from "@/lib/locationData";
import { useCallback, useEffect, useRef, useState } from "react";
import { useAuth } from "@/hooks/core/useAuth";
import { useIsAdmin } from "@/hooks/core/useIsAdmin";
import { supabase } from "@/integrations/supabase/client";
import { generateImagePath, uploadImage } from "@/lib/imageUpload";
import { toast } from "@/hooks/core/use-toast";
import { compressAvatar } from "@/lib/imageCompression";
import FallbackAvatarPicker from "@/components/profile/FallbackAvatarPicker";
import { useUpdateProfile, useUpdateAvatar } from "@/hooks/profile/useProfileMutations";
import { scanFileWithToast } from "@/lib/fileSecurityScanner";
import { createProfileUpdatePost } from "@/lib/profilePostHelper";
import ImageCropModal from "@/components/admin/ImageCropModal";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Calendar } from "@/components/ui/calendar";
import { cn } from "@/lib/utils";
import { format, differenceInYears } from "date-fns";
import { UNDER_18_MESSAGE, isOldEnough, newestBirthMonth } from "@/lib/ageRule";
import { AgeRuleBadge, AgeRuleError } from "@/components/AgeRuleNotice";
import { normalizeFullName } from "@/lib/nameNormalize";
import { getCaptchaToken } from "@/lib/turnstile";
import { useT } from "@/i18n/I18nContext";
import { useCategories } from "@/hooks/useCategories";
import { categoryLabelKey, normaliseInterests } from "@/lib/categories";
import { InfoGroup, InfoRow, SettingsField, chipCls, fieldInputCls } from "@/components/settings/SettingsSection";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Avatar, AvatarImage } from "@/components/ui/avatar";

/**
 * Photography categories come from `public.categories` now — the single source
 * of truth. This array used to be duplicated verbatim here, in
 * OnboardingModal.tsx and in Discover.tsx.
 *
 * Owner 30 Nov 2026 — compact page: Edit Profile holds ONLY what other people see
 * about the member and who may see it. App + privacy preferences (language,
 * notifications, offline videos, mobile data, search engines, active status, read
 * receipts) and password live in Dashboard → Settings (AppPreferencesSettings).
 */

const EditProfile = () => {
  const t = useT();
  const { user, loading: authLoading } = useAuth();
  const { isAdmin } = useIsAdmin();
  
  const navigate = useNavigate();
  const profileMutation = useUpdateProfile();
  const avatarMutation = useUpdateAvatar();
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [saveStatus, setSaveStatus] = useState<"idle" | "saving" | "saved" | "error">("idle");
  const autoSaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const initialLoadDone = useRef(false);
  // Password reset lives in Dashboard → Settings (one place).

  const [fullName, setFullName] = useState("");
  const [bio, setBio] = useState("");
  const [portfolioUrl, setPortfolioUrl] = useState("");
  const [interests, setInterests] = useState<string[]>([]);
  const [editing, setEditing] = useState<string | null>(null);
  const restoreRef = useRef<(() => void) | null>(null);
  const { data: categories = [] } = useCategories();
  const [facebookUrl, setFacebookUrl] = useState(""); // stores username only
  const [instagramUrl, setInstagramUrl] = useState(""); // stores username only
  const [twitterUrl, setTwitterUrl] = useState("");
  const [youtubeUrl, setYoutubeUrl] = useState("");
  const [websiteUrl, setWebsiteUrl] = useState("");
  const [avatarUrl, setAvatarUrl] = useState<string | null>(null);
  // He / She — see the field in the JSX below. Empty string = not answered.
  const [gender, setGender] = useState<string>("");
  const [uploadingAvatar, setUploadingAvatar] = useState(false);
  const [customUrl, setCustomUrl] = useState("");
  const [customUrlAvailable, setCustomUrlAvailable] = useState<boolean | null>(null);
  const [checkingCustomUrl, setCheckingCustomUrl] = useState(false);
  const [urlSuggestions, setUrlSuggestions] = useState<string[]>([]);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [addressLine1, setAddressLine1] = useState("");
  const [addressLine2, setAddressLine2] = useState("");
  const [city, setCity] = useState("");
  const [state, setState] = useState("");
  const [country, setCountry] = useState("");
  const [postalCode, setPostalCode] = useState("");
  const [phone, setPhone] = useState("");
  const [whatsapp, setWhatsapp] = useState("");
  const [privacySettings, setPrivacySettings] = useState<Record<string, PrivacyLevel>>({ ...DEFAULT_PRIVACY });
  const [pronouns, setPronouns] = useState("");
  const [currentCity, setCurrentCity] = useState("");
  const [workplace, setWorkplace] = useState("");
  const [education, setEducation] = useState("");
  
  
  const [dateOfBirth, setDateOfBirth] = useState<Date | undefined>(undefined);
  const [dobError, setDobError] = useState("");
  const [dobOpen, setDobOpen] = useState(false);
  const [dobDayMonthPrivacy, setDobDayMonthPrivacy] = useState<PrivacyLevel>("friends");
  const [dobYearPrivacy, setDobYearPrivacy] = useState<PrivacyLevel>("only_me");
  // Search-engine, active-status and read-receipt switches: Dashboard → Settings
  // (AppPreferencesSettings). privacy_settings below keeps their stored keys untouched.

  const setFieldPrivacy = (field: string, value: PrivacyLevel) => {
    setPrivacySettings((prev) => ({ ...prev, [field]: value }));
  };

  // Validation errors
  const [errors, setErrors] = useState<Record<string, string>>({});

  // Cascading location lists
  const availableCountries = [...new Set([...getCountries(), ...COUNTRIES])].sort();
  const availableStates = country ? getStatesForCountry(country) : [];
  const availableCities = country && state ? getCitiesForState(country, state) : [];

  // Validation helpers
  const validateFullName = (value: string): string => {
    if (!value.trim()) return "Name is required";
    if (value.trim().length < 2) return "Name must be at least 2 characters";
    if (value.trim().length > 37) return "Name must be 37 characters or less";
    if (/<[^>]*>/i.test(value)) return "Name cannot contain HTML tags";
    if (/[<>{}()\[\]\\\/;`$]/.test(value)) return "Name contains invalid characters";
    if (/script|javascript|onerror|onclick/i.test(value)) return "Name contains prohibited content";
    if (!/^[\p{L}\p{M}\s'\-.,]+$/u.test(value.trim())) return "Name can only contain letters, spaces, hyphens, apostrophes, and periods";
    return "";
  };

  const validateBio = (value: string): string => {
    if (value.length > 500) return "Bio must be less than 500 characters";
    if (/<script[\s>]/i.test(value)) return "Bio cannot contain script tags";
    if (/javascript\s*:/i.test(value)) return "Bio contains prohibited content";
    if (/<iframe|<object|<embed|<form/i.test(value)) return "Bio cannot contain HTML elements";
    if (/on\w+\s*=\s*["']/i.test(value)) return "Bio contains prohibited event handlers";
    return "";
  };

  const handleFullNameChange = (val: string) => {
    setFullName(val);
    setErrors((prev) => ({ ...prev, fullName: validateFullName(val) }));
  };

  const handleBioChange = (val: string) => {
    if (val.length > 500) return; // Hard cap
    setBio(val);
    setErrors((prev) => ({ ...prev, bio: validateBio(val) }));
  };

  const validatePhone = (value: string): string => {
    if (!value.trim()) return "";
    const cleaned = value.replace(/[\s\-()]/g, "");
    if (!/^\+?\d{7,15}$/.test(cleaned)) return "Enter a valid phone number (7-15 digits, optional + prefix)";
    return "";
  };

  const validatePostalCode = (value: string): string => {
    if (!value.trim()) return "";
    if (!/^[A-Za-z0-9\s\-]{3,10}$/.test(value.trim())) return "Enter a valid postal/ZIP code";
    return "";
  };

  // Social handle validation disabled — accept anything the user types.
  const validateFacebook = (_value: string): string => "";
  const validateInstagram = (_value: string): string => "";
  const validateTwitter = (_value: string): string => "";
  const validateYoutube = (_value: string): string => "";

  const RESERVED_URLS = ["login","signup","forgot-password","reset-password","dashboard","edit-profile","profile","friends","feed","discover","competitions","admin","judge","journal","courses","certificates","verify","winners","premium-members","wallet","featured-artist","referrals","help-support","page","hashtag","not-found","root","system","api","support","help","contact","about","settings","user","users","www","mail","ftp","cdn","static","assets","media","photos","unsubscribe","cookie-policy","post","entry","certificate"];

  const validateCustomUrl = (value: string): string =>
    validateCustomUrlValue(value, RESERVED_URLS);

  const customUrlTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const generateSuggestions = async (base: string) => {
    const suffixes = ["_01", ".photo", ".official", ".in", ".art"];
    const prefixes = ["real", "the"];
    const candidates = [
      ...suffixes.map((s) => base + s),
      ...prefixes.map((p) => p + base),
    ].filter((c) => c.length >= 3 && c.length <= 50);

    const { data: taken } = await (supabase
      .rpc("check_custom_urls_taken" as any, { _urls: candidates }) as any);

    const takenSet = new Set(
      ((taken as any[]) || []).map((r: any) => r.custom_url?.toLowerCase())
    );
    setUrlSuggestions(candidates.filter((c) => !takenSet.has(c)).slice(0, 5));
  };

  const handleCustomUrlChange = (val: string) => {
    const cleaned = val.replace(/\s/g, "").toLowerCase();
    setCustomUrl(cleaned);
    setCustomUrlAvailable(null);
    setUrlSuggestions([]);
    const err = validateCustomUrl(cleaned);
    setErrors((prev) => ({ ...prev, customUrl: err }));
    if (err || !cleaned) {
      if (customUrlTimerRef.current) clearTimeout(customUrlTimerRef.current);
      return;
    }
    if (customUrlTimerRef.current) clearTimeout(customUrlTimerRef.current);
    customUrlTimerRef.current = setTimeout(async () => {
      setCheckingCustomUrl(true);
      const { data: resolved } = await (supabase
        .rpc("resolve_custom_url" as any, { _url: cleaned }) as any);
      const data = Array.isArray(resolved) ? resolved[0] : null;
      setCheckingCustomUrl(false);
      if (!data) {
        setCustomUrlAvailable(true);
        return;
      }
      if ((data as any).user_id === user?.id) {
        setCustomUrlAvailable(true);
        return;
      }
      if ((data as any).is_current) {
        setCustomUrlAvailable(false);
        if (cleaned.length >= 3) generateSuggestions(cleaned);
        return;
      }
      const releasedAt = (data as any).released_at ? new Date((data as any).released_at) : null;
      if (releasedAt && Date.now() - releasedAt.getTime() < 30 * 24 * 60 * 60 * 1000) {
        setCustomUrlAvailable(false);
        setErrors((prev) => ({ ...prev, customUrl: `This URL was recently released. Available after ${new Date(releasedAt.getTime() + 30 * 24 * 60 * 60 * 1000).toLocaleDateString()}.` }));
        if (cleaned.length >= 3) generateSuggestions(cleaned);
        return;
      }
      setCustomUrlAvailable(true);
    }, 400);
  };

  const handleSuggestionClick = (suggestion: string) => {
    setCustomUrl(suggestion);
    setUrlSuggestions([]);
    setCustomUrlAvailable(true);
    setErrors((prev) => ({ ...prev, customUrl: "" }));
  };

  const handleFacebookChange = (val: string) => {
    const cleaned = val.replace(/\s/g, "");
    setFacebookUrl(cleaned);
    
    setErrors((prev) => ({ ...prev, facebook: validateFacebook(cleaned) }));
  };

  const handleInstagramChange = (val: string) => {
    const cleaned = val.replace(/\s/g, "");
    setInstagramUrl(cleaned);
    
    setErrors((prev) => ({ ...prev, instagram: validateInstagram(cleaned) }));
  };

  const handleTwitterChange = (val: string) => {
    const cleaned = val.replace(/\s/g, "");
    setTwitterUrl(cleaned);
    
    setErrors((prev) => ({ ...prev, twitter: validateTwitter(cleaned) }));
  };

  const handleYoutubeChange = (val: string) => {
    const cleaned = val.replace(/\s/g, "");
    setYoutubeUrl(cleaned);
    
    setErrors((prev) => ({ ...prev, youtube: validateYoutube(cleaned) }));
  };

  const handlePhoneChange = (val: string) => {
    setPhone(val);
    setErrors((prev) => ({ ...prev, phone: validatePhone(val) }));
  };

  const handleWhatsappChange = (val: string) => {
    setWhatsapp(val);
    setErrors((prev) => ({ ...prev, whatsapp: validatePhone(val) }));
  };

  const handlePostalCodeChange = (val: string) => {
    setPostalCode(val);
    setErrors((prev) => ({ ...prev, postalCode: validatePostalCode(val) }));
  };

  const handleCountryChange = (val: string) => {
    setCountry(val);
    setState("");
    setCity("");
  };

  const handleStateChange = (val: string) => {
    setState(val);
    setCity("");
  };

  useEffect(() => {
    if (!authLoading && !user) navigate("/login");
  }, [user, authLoading, navigate]);

  useEffect(() => {
    if (!user) return;
    const fetch = async () => {
      const { data } = await supabase
        .from("profiles")
        .select("*")
        .eq("id", user.id)
        .single();
      if (data) {
        setFullName(data.full_name || "");
        setBio(data.bio || "");
        setPortfolioUrl(data.portfolio_url || "");
        // Legacy fallback: this column held English display labels until
        // 2026-08-12, so an unmigrated row still shows the member's own
        // choices as selected rather than an empty picker they would then
        // unknowingly save over.
        setInterests(normaliseInterests(data.photography_interests));
        const rawFb = (data as any).facebook_url || "";
        setFacebookUrl(rawFb.replace(/^https?:\/\/(www\.)?facebook\.com\//i, "").replace(/\/$/, ""));
        const rawIg = (data as any).instagram_url || "";
        setInstagramUrl(rawIg.replace(/^https?:\/\/(www\.)?instagram\.com\//i, "").replace(/\/$/, ""));
        const rawTw = (data as any).twitter_url || "";
        setTwitterUrl(rawTw.replace(/^https?:\/\/(www\.)?(twitter\.com|x\.com)\//i, "").replace(/\/$/, ""));
        const rawYt = (data as any).youtube_url || "";
        setYoutubeUrl(rawYt.replace(/^https?:\/\/(www\.)?youtube\.com\/@?/i, "").replace(/\/$/, ""));
        setWebsiteUrl((data as any).website_url || "");
        setAvatarUrl(data.avatar_url || null);
        setGender(((data as any).gender as string) || "");
        setCustomUrl((data as any).custom_url || "");
        setAddressLine1((data as any).address_line1 || "");
        setAddressLine2((data as any).address_line2 || "");
        setCity((data as any).city || "");
        setState((data as any).state || "");
        setCountry((data as any).country || "");
        setPostalCode((data as any).postal_code || "");
        setPhone((data as any).phone || "");
        setWhatsapp((data as any).whatsapp || "");
        setPronouns((data as any).pronouns || "");
        setCurrentCity((data as any).current_city || "");
        setWorkplace((data as any).workplace || "");
        setEducation((data as any).education || "");
        
        if ((data as any).date_of_birth) {
          setDateOfBirth(new Date((data as any).date_of_birth + "T00:00:00"));
        }
        if ((data as any).privacy_settings) {
          const ps = (data as any).privacy_settings;
          // Keeps every stored key (active_status, read_receipts …) so a save here never resets them.
          setPrivacySettings({ ...DEFAULT_PRIVACY, ...ps });
          if (ps.dob_day_month) setDobDayMonthPrivacy(ps.dob_day_month);
          if (ps.dob_year) setDobYearPrivacy(ps.dob_year);
        }
      }
      setLoading(false);
    };
    fetch();
  }, [user]);

  /* ── Avatar upload: file select → crop → preview + caption → upload ── */
  const [avatarCropSrc, setAvatarCropSrc] = useState<string | null>(null);
  const [avatarCroppedFile, setAvatarCroppedFile] = useState<File | null>(null);
  const [avatarPreviewUrl, setAvatarPreviewUrl] = useState<string | null>(null);
  const [avatarCaption, setAvatarCaption] = useState("");
  const [showAvatarPreview, setShowAvatarPreview] = useState(false);


  const handleAvatarFileSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!file.type.startsWith("image/")) {
      toast({ title: t("ep.selectImage"), variant: "destructive" });
      return;
    }
    setAvatarCropSrc(URL.createObjectURL(file));
    // reset input so same file can be re-selected
    e.target.value = "";
  };

  const handleAvatarCropDone = (croppedFile: File) => {
    if (avatarCropSrc) URL.revokeObjectURL(avatarCropSrc);
    setAvatarCropSrc(null);
    setAvatarCroppedFile(croppedFile);
    setAvatarPreviewUrl(URL.createObjectURL(croppedFile));
    setAvatarCaption("");
    setShowAvatarPreview(true);
  };

  const handleAvatarCropCancel = () => {
    if (avatarCropSrc) URL.revokeObjectURL(avatarCropSrc);
    setAvatarCropSrc(null);
  };

  const handleAvatarConfirmUpload = async () => {
    if (!avatarCroppedFile || !user) return;
    setUploadingAvatar(true);
    try {
      const safe = await scanFileWithToast(avatarCroppedFile, toast, { allowedTypes: "image" });
      if (!safe) { setUploadingAvatar(false); return; }
      const { webpFile } = await compressAvatar(avatarCroppedFile);
      const filePath = generateImagePath({ userId: user.id, type: "avatar", ext: "webp" });
      const result = await uploadImage({ bucket: "avatars", file: webpFile, path: filePath, type: "avatar", fileName: "avatar.webp" });
      const newUrl = `${result.url}?t=${Date.now()}`;
      await avatarMutation.mutateAsync({ avatarUrl: newUrl, storagePath: filePath });
      setAvatarUrl(newUrl);
      await createProfileUpdatePost(user.id, "avatar", newUrl, avatarCaption || undefined);
      toast({ title: t("ep.pictureUpdated") });
    } catch (err: any) {
      toast({ title: t("mp.uploadFailed"), description: err.message, variant: "destructive" });
    }
    setUploadingAvatar(false);
    setShowAvatarPreview(false);
    setAvatarCroppedFile(null);
    if (avatarPreviewUrl) URL.revokeObjectURL(avatarPreviewUrl);
    setAvatarPreviewUrl(null);
    setAvatarCaption("");
  };

  const handleAvatarPreviewCancel = () => {
    setShowAvatarPreview(false);
    setAvatarCroppedFile(null);
    if (avatarPreviewUrl) URL.revokeObjectURL(avatarPreviewUrl);
    setAvatarPreviewUrl(null);
    setAvatarCaption("");
  };


  const toggleInterest = (interest: string) => {
    setInterests((prev) =>
      prev.includes(interest) ? prev.filter((i) => i !== interest) : [...prev, interest]
    );
  };

  const profileData = {
    avatar_url: avatarUrl,
    // He / She. NULL when not answered — profiles_gender_check allows only
    // male, female or NULL, so an empty string must never be sent.
    gender: gender || null,
    full_name: fullName,
    bio,
    portfolio_url: portfolioUrl,
    photography_interests: interests,
    facebook_url: facebookUrl.trim() ? `https://www.facebook.com/${facebookUrl.trim()}` : null,
    instagram_url: instagramUrl.trim() ? `https://www.instagram.com/${instagramUrl.trim()}` : null,
    website_url: websiteUrl,
    address_line1: addressLine1,
    city,
    state,
    country,
    postal_code: postalCode,
    phone,
    whatsapp,
  };

  const performSave = useCallback(async () => {
    if (!user) return;
    // A refused date of birth is never saved (autosave included).
    if (dobError) { setSaveStatus("error"); return; }
    // Validate all fields
    const nameErr = validateFullName(fullName);
    const bioErr = validateBio(bio);
    const phoneErr = validatePhone(phone);
    const whatsappErr = validatePhone(whatsapp);
    const postalErr = validatePostalCode(postalCode);
    const fbErr = validateFacebook(facebookUrl);
    const igErr = validateInstagram(instagramUrl);
    const twErr = validateTwitter(twitterUrl);
    const ytErr = validateYoutube(youtubeUrl);
    const customUrlErr = validateCustomUrl(customUrl);
    if (customUrl.trim() && customUrlAvailable === false) {
      setErrors((prev) => ({ ...prev, customUrl: t("ep.urlTaken") }));
      setSaveStatus("error");
      return;
    }
    if (nameErr || bioErr || phoneErr || whatsappErr || postalErr || fbErr || igErr || twErr || ytErr || customUrlErr) {
      setErrors({ fullName: nameErr, bio: bioErr, phone: phoneErr, whatsapp: whatsappErr, postalCode: postalErr, facebook: fbErr, instagram: igErr, twitter: twErr, youtube: ytErr, customUrl: customUrlErr });
      setSaveStatus("error");
      return;
    }
    setSaving(true);
    setSaveStatus("saving");
    try {
      const normalizedName = normalizeFullName(fullName);
      if (!normalizedName) {
        setErrors((prev) => ({ ...prev, fullName: "Name cannot be empty." }));
        setSaving(false);
        setSaveStatus("error");
        return;
      }
      // Handle custom_url via RPC (separate from profile update)
      const currentCustomUrl = customUrl.trim() || null;
      // We need to check if custom_url actually changed before calling RPC
      const { data: currentProfile } = await supabase
        .from("profiles")
        .select("custom_url")
        .eq("id", user.id)
        .maybeSingle();
      const existingUrl = (currentProfile as any)?.custom_url || null;
      
      if (currentCustomUrl !== existingUrl) {
        if (currentCustomUrl) {
          const { data: changed, error: rpcError } = await supabase.rpc("change_custom_url" as any, {
            _new_url: currentCustomUrl,
          }) as any;

          /*
           * THE 12-MONTH WINDOW REFUSAL IS ONE SENTENCE AND NOTHING ELSE.
           *
           * change_custom_url no longer raises for this case — it returns
           * { ok: false, reason, next_change_at } with next_change_at as a raw
           * ISO timestamptz, and the sentence is composed here so it renders in
           * the MEMBER'S timezone. See customUrlChangeWindow.ts for why that is
           * load-bearing rather than cosmetic.
           *
           * NO TOAST. The toast that used to wrap this was titled t("ep.urlError")
           * and prefixed "Failed to update custom URL" — which puts back the
           * exact words the Owner removed. He has said no more words twice. The
           * refusal is the inline field message, and that is the whole of it.
           */
          /*
           * ONLY THE RECOGNISED WINDOW REFUSAL GETS A DATE.
           *
           * windowRefusalDate returns null for anything it was not expecting —
           * an unrecognised reason code, a missing one, a malformed timestamp,
           * or a raised error. Those fall through to the plain failure below
           * with no date in them. The contract is MIXED while D1's uniform
           * ok:false change is deferred: format, reserved and taken still
           * arrive as raised errors and keep working exactly as they do today.
           * A dull message is an acceptable outcome; a wrong date is not.
           */
          const windowAt = windowRefusalDate(changed);
          if (windowAt) {
            setErrors((prev) => ({ ...prev, customUrl: changeRefusalMessage(windowAt) }));
            setSaveStatus("error");
            setSaving(false);
            return;
          }

          const refused = rpcError || (changed && (changed as { ok?: unknown }).ok === false);
          if (refused) {
            // No date, by construction. The field validator has usually already
            // said which rule was broken, so that message is left standing
            // rather than talked over.
            setErrors((prev) => ({
              ...prev,
              customUrl: prev.customUrl || (rpcError as any)?.message || t("ep.urlTaken"),
            }));
            setSaveStatus("error");
            setSaving(false);
            return;
          }
        }
        /*
         * THERE IS NO "ELSE" HERE ANY MORE, AND THAT IS THE CHANGE.
         *
         * This branch called clear_custom_url when a member emptied the field.
         * The Owner's rule is that having no profile URL is not a state a
         * member may choose — and since F-92 and F-95 the consequence is
         * concrete rather than theoretical: with no id address left to fall
         * back on, a cleared handle leaves that member with no reachable
         * profile URL at all and their name as plain text everywhere.
         *
         * An empty field is now refused by validateCustomUrl above, before this
         * function reaches any request, so the branch is unreachable as well as
         * unwanted. Refusing in the form rather than letting the request fail is
         * deliberate: the member gets a sentence they can act on instead of
         * whatever the backend would have said.
         *
         * Clearing still exists as a privileged action for the abuse case. It
         * is not the client's to call.
         */
      }

      await profileMutation.mutateAsync({
        full_name: normalizedName,
        bio: bio.trim() || null,
        portfolio_url: portfolioUrl.trim() || null,
        photography_interests: interests.length > 0 ? interests : null,
        facebook_url: facebookUrl.trim() ? `https://www.facebook.com/${facebookUrl.trim()}` : null,
        instagram_url: instagramUrl.trim() ? `https://www.instagram.com/${instagramUrl.trim()}` : null,
        twitter_url: twitterUrl.trim() ? `https://x.com/${twitterUrl.trim()}` : null,
        youtube_url: youtubeUrl.trim() ? `https://www.youtube.com/@${youtubeUrl.trim()}` : null,
        website_url: websiteUrl.trim() || null,
        address_line1: addressLine1.trim() || null,
        address_line2: addressLine2.trim() || null,
        city: city.trim() || null,
        state: state.trim() || null,
        country: country || null,
        postal_code: postalCode.trim() || null,
        phone: phone.trim() || null,
        whatsapp: whatsapp.trim() || null,
        
        privacy_settings: { ...privacySettings, dob_day_month: dobDayMonthPrivacy, dob_year: dobYearPrivacy },
        pronouns: pronouns.trim() || null,
        current_city: currentCity.trim() || null,
        workplace: workplace.trim() || null,
        education: education.trim() || null,
        date_of_birth: dateOfBirth ? `${dateOfBirth.getFullYear()}-${String(dateOfBirth.getMonth() + 1).padStart(2, "0")}-${String(dateOfBirth.getDate()).padStart(2, "0")}` : null,
        // Owner 30 Nov 2026: He / She was shown and changeable here but never sent, so it never saved.
        // Values match profiles_gender_check ('male' | 'female' | NULL).
        gender: gender === "male" || gender === "female" ? gender : null,
      });
      setSaveStatus("saved");
      setTimeout(() => setSaveStatus("idle"), 2000);
    } catch (e: any) {
      const msg = e?.message || "Save failed";
      toast({ title: t("ep.saveError"), description: msg, variant: "destructive" });
      setSaveStatus("error");
    }
    setSaving(false);
  }, [user, fullName, bio, portfolioUrl, interests, facebookUrl, instagramUrl, twitterUrl, youtubeUrl, websiteUrl, addressLine1, addressLine2, city, state, country, postalCode, phone, whatsapp, privacySettings, customUrl, customUrlAvailable, pronouns, currentCity, workplace, education, dateOfBirth, dobError, dobDayMonthPrivacy, dobYearPrivacy, gender]);

  // Debounced auto-save: triggers 1.5s after any field change
  const triggerAutoSave = useCallback(() => {
    if (!initialLoadDone.current) return;
    if (autoSaveTimerRef.current) clearTimeout(autoSaveTimerRef.current);
    setSaveStatus("idle");
    autoSaveTimerRef.current = setTimeout(() => {
      performSave();
    }, 1500);
  }, [performSave]);

  // Watch all form fields for changes and trigger auto-save.
  // Owner 30 Nov 2026: gender, birthday and the two birthday-visibility choices were missing here, so changing
  // only one of them never saved.
  useEffect(() => {
    triggerAutoSave();
    return () => {
      if (autoSaveTimerRef.current) clearTimeout(autoSaveTimerRef.current);
    };
  }, [fullName, bio, portfolioUrl, interests, facebookUrl, instagramUrl, twitterUrl, youtubeUrl, websiteUrl, addressLine1, addressLine2, city, state, country, postalCode, phone, whatsapp, privacySettings, customUrl, pronouns, currentCity, workplace, education, gender, dateOfBirth, dobDayMonthPrivacy, dobYearPrivacy]);

  // Mark initial load as done after profile is fetched
  useEffect(() => {
    if (!loading) {
      // Small delay to skip the initial state-setting triggers
      setTimeout(() => { initialLoadDone.current = true; }, 200);
    }
  }, [loading]);

  if (authLoading || loading) {
    return (
      <main className="min-h-screen bg-background flex items-center justify-center">
        <div className="text-xs text-muted-foreground animate-pulse">{t("common.loading")}</div>
      </main>
    );
  }

  /* ───── Personal info (Owner 30 Nov 2026: Google hub, like myaccount.google.com › Personal info) ─────
   * Rows show the value and who can see it. Tapping a row opens ONE focused editor (full screen on a phone,
   * a small window on a computer) with big inputs, three clear "who can see this" choices, and Cancel / Save.
   * The fields inside are the same state + validators as before, so auto-save still stores them; Cancel puts
   * back the values the editor opened with (and that restore is auto-saved the same way).
   */
  type EditorKey = "photo" | "name" | "birthday" | "you" | "joined" | "bio" | "city" | "work" | "school" | "portfolio" | "email" | "phone" | "address" | "links" | "interests";
  const bigInputCls = cn(fieldInputCls, "h-11 text-base");
  const linkPrefixCls = "flex h-11 items-center rounded-l-md border border-r-0 border-border bg-muted px-2.5 text-sm text-muted-foreground whitespace-nowrap select-none";
  const socialLinks = [
    { key: "facebook", icon: Facebook, label: "Facebook", prefix: "facebook.com/", value: facebookUrl, onChange: handleFacebookChange, max: 100, ph: "yourprofile" },
    { key: "instagram", icon: Instagram, label: "Instagram", prefix: "instagram.com/", value: instagramUrl, onChange: handleInstagramChange, max: 30, ph: "yourhandle" },
    { key: "twitter", icon: Twitter, label: "X", prefix: "x.com/", value: twitterUrl, onChange: handleTwitterChange, max: 15, ph: "yourhandle" },
    { key: "youtube", icon: Youtube, label: "YouTube", prefix: "youtube.com/@", value: youtubeUrl, onChange: handleYoutubeChange, max: 100, ph: "yourchannel" },
  ] as const;
  const fieldError = (msg?: string) =>
    msg ? (
      <span className="mt-1 flex items-center gap-1 text-xs text-destructive">
        <AlertCircle className="h-3 w-3" /> {msg}
      </span>
    ) : null;
  const pv = (k: string, d: PrivacyLevel = "public") => (privacySettings[k] || d) as PrivacyLevel;
  const addressText = [addressLine1, addressLine2, city, state, postalCode, country].map((s) => s.trim()).filter(Boolean).join(", ");
  const setLinks = socialLinks.filter((s) => s.value.trim());
  const linksText = [...setLinks.map((s) => `${s.prefix}${s.value.trim()}`), ...(websiteUrl.trim() ? [websiteUrl.trim()] : [])];
  const pickedInterests = categories.filter((c) => interests.includes(c.slug)).map((c) => t(categoryLabelKey(c.slug), c.name));
  const editorErrors: Partial<Record<EditorKey, string[]>> = {
    name: ["fullName"], bio: ["bio"], phone: ["phone", "whatsapp"], address: ["postalCode"], links: ["facebook", "instagram", "twitter", "youtube"],
  };
  const editorHasError = (k: EditorKey | null) =>
    !!k && ((editorErrors[k] ?? []).some((e) => errors[e]) || (k === "birthday" && !!dobError));

  const openEditor = (k: EditorKey) => {
    const snap = {
      fullName, bio, pronouns, currentCity, workplace, education, portfolioUrl, phone, whatsapp,
      addressLine1, addressLine2, city, state, country, postalCode,
      facebookUrl, instagramUrl, twitterUrl, youtubeUrl, websiteUrl, interests, gender, dateOfBirth,
      dobDayMonthPrivacy, dobYearPrivacy, privacySettings, errors, dobError,
    };
    restoreRef.current = () => {
      setFullName(snap.fullName); setBio(snap.bio); setPronouns(snap.pronouns); setCurrentCity(snap.currentCity);
      setWorkplace(snap.workplace); setEducation(snap.education); setPortfolioUrl(snap.portfolioUrl);
      setPhone(snap.phone); setWhatsapp(snap.whatsapp); setAddressLine1(snap.addressLine1); setAddressLine2(snap.addressLine2);
      setCity(snap.city); setState(snap.state); setCountry(snap.country); setPostalCode(snap.postalCode);
      setFacebookUrl(snap.facebookUrl); setInstagramUrl(snap.instagramUrl); setTwitterUrl(snap.twitterUrl);
      setYoutubeUrl(snap.youtubeUrl); setWebsiteUrl(snap.websiteUrl); setInterests(snap.interests); setGender(snap.gender);
      setDateOfBirth(snap.dateOfBirth); setDobDayMonthPrivacy(snap.dobDayMonthPrivacy); setDobYearPrivacy(snap.dobYearPrivacy);
      setPrivacySettings(snap.privacySettings); setErrors(snap.errors); setDobError(snap.dobError);
    };
    setEditing(k);
  };
  const cancelEditor = () => { restoreRef.current?.(); restoreRef.current = null; setEditing(null); };
  const saveEditor = () => { if (editorHasError(editing as EditorKey | null)) return; restoreRef.current = null; setEditing(null); };

  const editorTitle: Record<EditorKey, string> = {
    photo: "Profile picture", name: "Name", birthday: "Birthday", you: "Gender and pronouns", joined: "Member since",
    bio: "Bio", city: "Current city", work: "Workplace", school: "Education", portfolio: "Portfolio website",
    email: "Email", phone: "Phone", address: "Address", links: "Links", interests: "Photography interests",
  };

  const renderEditor = (k: EditorKey) => {
    switch (k) {
      case "photo":
        return (
          <>
            <div className="flex flex-col items-center gap-3">
              {avatarUrl ? (
                <img referrerPolicy="no-referrer" loading="lazy" decoding="async" src={avatarUrl} alt="Profile" className="h-28 w-28 rounded-full object-cover border border-border" />
              ) : (
                <div className="flex h-28 w-28 items-center justify-center rounded-full border border-border bg-muted"><User className="h-10 w-10 text-muted-foreground/40" /></div>
              )}
              <Button type="button" variant="secondary" onClick={() => fileInputRef.current?.click()} disabled={uploadingAvatar}>
                {uploadingAvatar ? <Loader2 className="animate-spin" /> : <Camera />}
                {uploadingAvatar ? "Uploading…" : avatarUrl ? "Upload a new photo" : "Upload a photo"}
              </Button>
              <p className="text-xs text-muted-foreground">JPG, PNG or WebP, up to 5 MB.</p>
            </div>
            {/*
              "user can change too" (owner, 2026-08-05). Renders ONLY for members
              with no uploaded photo — see FallbackAvatarPicker.
            */}
            <FallbackAvatarPicker currentAvatarUrl={avatarUrl} onPicked={(url) => setAvatarUrl(url)} />
            <PrivacyChoice value={pv("avatar")} onChange={(v) => setFieldPrivacy("avatar", v)} />
          </>
        );
      case "name":
        return (
          <SettingsField label={t("auth.fullName")} htmlFor="ep-full-name">
            <input id="ep-full-name" type="text" value={fullName} onChange={(e) => handleFullNameChange(e.target.value)} maxLength={37} autoFocus
              disabled={isAdmin} className={cn(bigInputCls, errors.fullName && "border-destructive")} placeholder={t("ep.phFullName")} />
            {isAdmin && <p className="mt-1 text-xs text-muted-foreground">{t("ep.brandLocked")}</p>}
            {fieldError(errors.fullName)}
          </SettingsField>
        );
      case "birthday":
        return (
          <>
            <SettingsField label={<span className="inline-flex flex-wrap items-center gap-x-2">Date of birth <AgeRuleBadge /></span>}>
              <Popover open={dobOpen} onOpenChange={setDobOpen}>
                <PopoverTrigger asChild>
                  <button type="button" className={cn(bigInputCls, "flex items-center justify-between text-left", !dateOfBirth && "text-muted-foreground")}>
                    <span>
                      {dateOfBirth ? format(dateOfBirth, "d MMMM yyyy") : "Select your date of birth"}
                      {dateOfBirth && <span className="ml-1.5 text-sm text-muted-foreground">· {differenceInYears(new Date(), dateOfBirth)} years</span>}
                    </span>
                    <CalendarIcon className="h-4 w-4 text-primary" />
                  </button>
                </PopoverTrigger>
                <PopoverContent className="w-auto p-0 z-[200]" align="start">
                  <Calendar
                    mode="single"
                    selected={dateOfBirth}
                    onSelect={(d) => {
                      setDateOfBirth(d);
                      setDobError(d && !isOldEnough(d) ? UNDER_18_MESSAGE : "");
                    }}
                    disabled={(date) => date > new Date() || date < new Date("1900-01-01")}
                    // react-day-picker v10 renames — see OnboardingModal for the
                    // full note. `endMonth` is the newest month the age rule allows;
                    // `disabled` below forbids a future date;
                    // the dropdown range only decides what can be SCROLLED to.
                    captionLayout="dropdown"
                    startMonth={new Date(1940, 0)}
                    endMonth={newestBirthMonth()}
                    autoFocus
                    className={cn("p-3 pointer-events-auto")}
                  />
                  <div className="flex justify-end px-3 pb-3">
                    <Button type="button" size="sm" onClick={() => setDobOpen(false)}>OK</Button>
                  </div>
                </PopoverContent>
              </Popover>
              <AgeRuleError message={dobError} />
            </SettingsField>
            <PrivacyChoice label="Who can see your birthday (day and month)" value={dobDayMonthPrivacy} onChange={setDobDayMonthPrivacy} />
            <PrivacyChoice label="Who can see your birth year" value={dobYearPrivacy} onChange={setDobYearPrivacy} />
          </>
        );
      case "you":
        return (
          <>
            {/*
              He / She. Same wording as the signup form, same single purpose:
              choosing a fitting stand-in picture. Never used for permissions.
              Changing it re-points the stand-in cartoon to the matching set via
              trg_sync_fallback_avatar_to_gender (migration 20260805120000).
            */}
            <SettingsField label="You are">
              <div className="grid grid-cols-2 gap-1.5">
                {[{ value: "male", label: "He" }, { value: "female", label: "She" }].map((g) => (
                  <button key={g.value} type="button" onClick={() => setGender(gender === g.value ? "" : g.value)} aria-pressed={gender === g.value}
                    className={cn(chipCls(gender === g.value), "h-11 justify-center text-sm")}>
                    {g.label}
                  </button>
                ))}
              </div>
              <p className="mt-1 text-xs text-muted-foreground">Used only to pick a fitting stand-in picture when you have no photo.</p>
            </SettingsField>
            <SettingsField label={t("ep.pronouns")} htmlFor="ep-pronouns">
              <input id="ep-pronouns" type="text" value={pronouns} onChange={(e) => setPronouns(e.target.value)} maxLength={30} className={bigInputCls} placeholder="He/Him · She/Her · They/Them" />
            </SettingsField>
          </>
        );
      case "joined":
        return <PrivacyChoice label="Who can see the date you joined" value={pv("member_since", "only_me")} onChange={(v) => setFieldPrivacy("member_since", v)} />;
      case "bio":
        return (
          <>
            <SettingsField label={t("ep.bio")} htmlFor="ep-bio" extra={<span className="text-xs text-muted-foreground">{bio.length}/500</span>}>
              <textarea id="ep-bio" value={bio} onChange={(e) => handleBioChange(e.target.value)} maxLength={500} rows={5} autoFocus
                className={cn("w-full rounded-md border bg-background px-3 py-2.5 text-base outline-none transition-colors focus:border-primary focus:ring-1 focus:ring-primary/30 resize-none", errors.bio ? "border-destructive" : "border-border")}
                placeholder={t("ep.phBio")} />
              {fieldError(errors.bio)}
            </SettingsField>
            <PrivacyChoice value={pv("bio")} onChange={(v) => setFieldPrivacy("bio", v)} />
          </>
        );
      case "city":
        return (
          <SettingsField label={t("ep.currentCity")} htmlFor="ep-current-city">
            <input id="ep-current-city" type="text" value={currentCity} onChange={(e) => setCurrentCity(e.target.value)} maxLength={100} autoFocus className={bigInputCls} placeholder={t("ep.phCurrentCity")} />
          </SettingsField>
        );
      case "work":
        return (
          <SettingsField label={t("ep.workplace")} htmlFor="ep-workplace">
            <input id="ep-workplace" type="text" value={workplace} onChange={(e) => setWorkplace(e.target.value)} maxLength={150} autoFocus className={bigInputCls} placeholder={t("ep.phWorkplace")} />
          </SettingsField>
        );
      case "school":
        return (
          <SettingsField label={t("ep.education")} htmlFor="ep-education">
            <input id="ep-education" type="text" value={education} onChange={(e) => setEducation(e.target.value)} maxLength={150} autoFocus className={bigInputCls} placeholder={t("ep.phEducation")} />
          </SettingsField>
        );
      case "portfolio":
        return (
          <>
            <SettingsField label={t("dash.portfolioUrl")} htmlFor="ep-portfolio">
              <input id="ep-portfolio" type="url" inputMode="url" value={portfolioUrl} onChange={(e) => setPortfolioUrl(e.target.value)} maxLength={255} autoFocus className={bigInputCls} placeholder="https://your-portfolio.com" />
            </SettingsField>
            <PrivacyChoice value={pv("portfolio")} onChange={(v) => setFieldPrivacy("portfolio", v)} />
          </>
        );
      case "email":
        return (
          <>
            <div>
              <p className="text-xs font-medium text-muted-foreground">{t("dash.emailAddress")}</p>
              <p className="mt-0.5 text-base">{user?.email}</p>
              <p className="mt-1 text-xs text-muted-foreground">This is the address you sign in with. It can't be changed here.</p>
            </div>
            <PrivacyChoice value={pv("email", "only_me")} onChange={(v) => setFieldPrivacy("email", v)} />
          </>
        );
      case "phone":
        return (
          <>
            <SettingsField label={t("ep.phoneNumber")} htmlFor="ep-phone">
              <input id="ep-phone" type="tel" inputMode="tel" value={phone} onChange={(e) => handlePhoneChange(e.target.value)} maxLength={20} autoFocus
                className={cn(bigInputCls, errors.phone && "border-destructive")} placeholder="+91 XXXXX XXXXX" />
              {fieldError(errors.phone)}
            </SettingsField>
            <SettingsField label={t("ep.whatsapp")} htmlFor="ep-whatsapp">
              <input id="ep-whatsapp" type="tel" inputMode="tel" value={whatsapp} onChange={(e) => handleWhatsappChange(e.target.value)} maxLength={20}
                className={cn(bigInputCls, errors.whatsapp && "border-destructive")} placeholder="+91 XXXXX XXXXX" />
              {fieldError(errors.whatsapp)}
            </SettingsField>
            <PrivacyChoice value={pv("phone", "only_me")} onChange={(v) => setFieldPrivacy("phone", v)} />
          </>
        );
      case "address":
        return (
          <>
            <SettingsField label={t("ep.addr1")} htmlFor="ep-addr1">
              <input id="ep-addr1" type="text" value={addressLine1} onChange={(e) => setAddressLine1(e.target.value)} maxLength={200} autoFocus className={bigInputCls} placeholder={t("ep.phStreet")} />
            </SettingsField>
            <SettingsField label={t("ep.addr2")} htmlFor="ep-addr2">
              <input id="ep-addr2" type="text" value={addressLine2} onChange={(e) => setAddressLine2(e.target.value)} maxLength={200} className={bigInputCls} placeholder={t("ep.phApt")} />
            </SettingsField>
            <div className="grid grid-cols-2 gap-3">
              <SettingsField label={t("ep.country")} htmlFor="ep-country">
                <select id="ep-country" aria-label={t("ep.country")} value={country} onChange={(e) => handleCountryChange(e.target.value)} className={bigInputCls}>
                  <option value="">{t("ep.selectCountry")}</option>
                  {availableCountries.map((c) => <option key={c} value={c}>{c}</option>)}
                </select>
              </SettingsField>
              <SettingsField label={t("ep.stateProvince")} htmlFor="ep-state">
                <input id="ep-state" type="text" value={state} onChange={(e) => setState(e.target.value)} maxLength={100}
                  className={bigInputCls} placeholder={country ? "Enter state" : "Select country first"} disabled={!country} />
              </SettingsField>
              <SettingsField label={t("ep.city")} htmlFor="ep-city">
                {availableCities.length > 0 ? (
                  <select id="ep-city" aria-label={t("ep.city")} value={city} onChange={(e) => setCity(e.target.value)} className={bigInputCls}>
                    <option value="">{t("ep.selectCity")}</option>
                    {availableCities.map((c) => <option key={c} value={c}>{c}</option>)}
                  </select>
                ) : (
                  <input id="ep-city" type="text" value={city} onChange={(e) => setCity(e.target.value)} maxLength={100}
                    className={bigInputCls} placeholder={state ? "Enter city" : "Select state first"} disabled={!state && availableStates.length > 0} />
                )}
              </SettingsField>
              <SettingsField label={t("ep.postalCode")} htmlFor="ep-postal">
                <input id="ep-postal" type="text" inputMode="numeric" value={postalCode} onChange={(e) => handlePostalCodeChange(e.target.value)} maxLength={10}
                  className={cn(bigInputCls, errors.postalCode && "border-destructive")} placeholder={t("ep.phPostal")} />
                {fieldError(errors.postalCode)}
              </SettingsField>
            </div>
            <PrivacyChoice value={pv("city_country")} onChange={(v) => setFieldPrivacy("city_country", v)} />
          </>
        );
      case "links":
        return (
          <>
            {socialLinks.map((s, i) => (
              <SettingsField key={s.key} label={<span className="inline-flex items-center gap-1.5"><s.icon className="h-3.5 w-3.5" />{s.label}</span>}>
                <div className="flex">
                  <span className={linkPrefixCls}>{s.prefix}</span>
                  <input type="text" value={s.value} onChange={(e) => s.onChange(e.target.value)} maxLength={s.max} aria-label={s.label} autoFocus={i === 0}
                    autoCapitalize="none" autoCorrect="off" spellCheck={false}
                    className={cn(bigInputCls, "rounded-l-none", errors[s.key] && "border-destructive")} placeholder={s.ph} />
                </div>
                {fieldError(errors[s.key])}
              </SettingsField>
            ))}
            <SettingsField label={<span className="inline-flex items-center gap-1.5"><Globe className="h-3.5 w-3.5" />Website</span>} htmlFor="ep-website">
              <input id="ep-website" type="url" inputMode="url" value={websiteUrl} onChange={(e) => setWebsiteUrl(e.target.value)} maxLength={500} className={bigInputCls} placeholder="https://yourwebsite.com" />
            </SettingsField>
            <PrivacyChoice value={pv("social_links")} onChange={(v) => setFieldPrivacy("social_links", v)} />
          </>
        );
      case "interests":
        return (
          <>
            <div className="flex flex-wrap gap-1.5">
              {categories.map((cat) => {
                const selected = interests.includes(cat.slug);
                return (
                  <button key={cat.slug} type="button" onClick={() => toggleInterest(cat.slug)} aria-pressed={selected} className={cn(chipCls(selected), "py-1.5 text-sm")}>
                    {/* Slug stored, translated name shown. */}
                    {t(categoryLabelKey(cat.slug), cat.name)}
                    {selected && <X className="h-3.5 w-3.5" />}
                  </button>
                );
              })}
            </div>
            <PrivacyChoice value={pv("interests")} onChange={(v) => setFieldPrivacy("interests", v)} />
          </>
        );
    }
  };

  return (
    <main className="min-h-screen bg-background text-foreground relative">
      {/* Floating saved indicator */}
      {saveStatus === "saved" && (
        <div className="fixed top-[calc(var(--safe-top)+0.75rem)] left-1/2 -translate-x-1/2 z-[120] flex items-center gap-1.5 bg-primary/10 border border-primary/30 text-primary px-4 py-1.5 rounded-md text-xs animate-in fade-in slide-in-from-top-2 duration-300">
          <CheckCircle2 className="h-3 w-3" />
          Saved
        </div>
      )}
      <input ref={fileInputRef} type="file" accept="image/*" onChange={handleAvatarFileSelect} className="hidden" />
      <div className="container mx-auto max-w-3xl space-y-4 px-3 py-4 md:px-4 md:py-8">
        {/* Header */}
        <div>
          <Button asChild variant="ghost" size="sm" className="-ml-2 h-8 px-2 text-muted-foreground">
            <Link to="/dashboard"><ArrowLeft /> Your account</Link>
          </Button>
          <div className="mt-1 flex items-start justify-between gap-3">
            <div>
              <h1 className="text-xl font-semibold md:text-2xl">Personal info</h1>
              <p className="text-sm text-muted-foreground">Info about you, and who can see it on 50mm Retina World.</p>
            </div>
            <div className="shrink-0 pt-1.5 text-xs text-muted-foreground" aria-live="polite">
              {saveStatus === "saving" && <span className="inline-flex items-center gap-1"><Loader2 className="h-3 w-3 animate-spin" />{t("ep.saving")}</span>}
              {saveStatus === "saved" && <span className="inline-flex items-center gap-1 text-primary"><CheckCircle2 className="h-3 w-3" />{t("common.saved")}</span>}
              {saveStatus === "error" && <span className="inline-flex items-center gap-1 text-destructive"><CloudOff className="h-3 w-3" />{t("ep.fixErrors")}</span>}
              {saveStatus === "idle" && <span className="inline-flex items-center gap-1"><Cloud className="h-3 w-3" />{t("ep.autoSaved")}</span>}
            </div>
          </div>
        </div>

        <div className="rounded-xl border border-border bg-card px-4 py-3 md:px-5">
          <ProfileCompletionBar profile={profileData} />
        </div>

        <InfoGroup title="Basic info" description="Some of this may be visible to other people on 50mm Retina World.">
          <InfoRow label="Profile picture" onClick={() => openEditor("photo")} extra={<PrivacyIcon value={pv("avatar")} />}
            value={avatarUrl ? <span className="inline-flex items-center gap-2"><Avatar className="h-8 w-8"><AvatarImage src={avatarUrl} alt="" /></Avatar>Change photo</span> : undefined}
            placeholder="Add a profile photo" />
          <InfoRow label="Name" value={fullName} placeholder="Add your name" onClick={() => openEditor("name")} />
          <InfoRow label="Birthday" value={dateOfBirth ? format(dateOfBirth, "d MMMM yyyy") : undefined} placeholder="Add your birthday"
            extra={dateOfBirth ? <PrivacyIcon value={dobDayMonthPrivacy} /> : undefined} onClick={() => openEditor("birthday")} />
          <InfoRow label="Gender and pronouns" value={[gender === "male" ? "He" : gender === "female" ? "She" : "", pronouns.trim()].filter(Boolean).join(" · ")}
            placeholder="Add" onClick={() => openEditor("you")} />
          <InfoRow label="Member since" value={<span className="inline-flex items-center gap-1.5"><PrivacyIcon value={pv("member_since", "only_me")} />{pv("member_since", "only_me") === "only_me" ? "Only you see your join date" : pv("member_since") === "friends" ? "Friends see your join date" : "Everyone sees your join date"}</span>}
            onClick={() => openEditor("joined")} />
        </InfoGroup>

        <InfoGroup title="About you" description="Shown on your profile.">
          <InfoRow label="Bio" value={bio.trim()} placeholder="Describe yourself as a photographer" extra={bio.trim() ? <PrivacyIcon value={pv("bio")} /> : undefined} onClick={() => openEditor("bio")} />
          <InfoRow label="Current city" value={currentCity.trim()} placeholder="Add current city" onClick={() => openEditor("city")} />
          <InfoRow label="Workplace" value={workplace.trim()} placeholder="Add workplace" onClick={() => openEditor("work")} />
          <InfoRow label="Education" value={education.trim()} placeholder="Add school or university" onClick={() => openEditor("school")} />
          <InfoRow label="Portfolio" value={portfolioUrl.trim()} placeholder="Add portfolio website" extra={portfolioUrl.trim() ? <PrivacyIcon value={pv("portfolio")} /> : undefined} onClick={() => openEditor("portfolio")} />
        </InfoGroup>

        <InfoGroup title="Contact info">
          <InfoRow label="Email" value={user?.email} extra={<PrivacyIcon value={pv("email", "only_me")} />} onClick={() => openEditor("email")} />
          <InfoRow label="Phone" value={[phone.trim(), whatsapp.trim() ? `WhatsApp ${whatsapp.trim()}` : ""].filter(Boolean).join(" · ")} placeholder="Add phone number"
            extra={phone.trim() || whatsapp.trim() ? <PrivacyIcon value={pv("phone", "only_me")} /> : undefined} onClick={() => openEditor("phone")} />
          <InfoRow label="Address" value={addressText} placeholder="Add your address" extra={addressText ? <PrivacyIcon value={pv("city_country")} /> : undefined} onClick={() => openEditor("address")} />
        </InfoGroup>

        <InfoGroup title="Links and interests">
          <InfoRow label="Links" value={linksText.length ? `${linksText[0]}${linksText.length > 1 ? ` +${linksText.length - 1}` : ""}` : ""}
            placeholder="Add Facebook, Instagram, X, YouTube or a website" extra={linksText.length ? <PrivacyIcon value={pv("social_links")} /> : undefined} onClick={() => openEditor("links")} />
          <InfoRow label="Interests" value={pickedInterests.length ? `${pickedInterests.slice(0, 3).join(", ")}${pickedInterests.length > 3 ? ` +${pickedInterests.length - 3}` : ""}` : ""}
            placeholder="Pick the kinds of photography you love" extra={pickedInterests.length ? <PrivacyIcon value={pv("interests")} /> : undefined} onClick={() => openEditor("interests")} />
        </InfoGroup>

        <p className="px-1 text-xs text-muted-foreground">
          Password, language, notifications and privacy switches are in{" "}
          <Link to="/dashboard" className="text-primary underline underline-offset-2">Your account</Link>.
        </p>
      </div>

      {/* One focused editor: full screen on a phone, a small window on a computer */}
      <Dialog open={editing !== null} onOpenChange={(o) => { if (!o) cancelEditor(); }}>
        <DialogContent className="fixed flex max-h-[100dvh] flex-col gap-0 p-0 sm:max-w-md max-sm:left-0 max-sm:top-0 max-sm:h-[100dvh] max-sm:max-w-none max-sm:translate-x-0 max-sm:translate-y-0 max-sm:border-0 max-sm:pt-[var(--safe-top)]">
          <DialogHeader className="border-b border-border px-5 py-4 text-left">
            <DialogTitle className="text-lg font-semibold">{editing ? editorTitle[editing as EditorKey] : ""}</DialogTitle>
            <DialogDescription className="text-xs">Changes save when you press Save.</DialogDescription>
          </DialogHeader>
          <div className="grid flex-1 content-start gap-4 overflow-y-auto px-5 py-4">{editing ? renderEditor(editing as EditorKey) : null}</div>
          <div className="flex justify-end gap-2 border-t border-border px-5 py-3 max-sm:pb-[calc(0.75rem+var(--safe-bottom))]">
            <Button type="button" variant="ghost" onClick={cancelEditor}>Cancel</Button>
            <Button type="button" onClick={saveEditor} disabled={editorHasError(editing as EditorKey | null)}>Save</Button>
          </div>
        </DialogContent>
      </Dialog>

      {/* Avatar Crop Modal */}
      {avatarCropSrc && (
        <ImageCropModal
          imageSrc={avatarCropSrc}
          onCropComplete={handleAvatarCropDone}
          onCancel={handleAvatarCropCancel}
          forcedAspect={1}
          targetWidth={400}
          targetHeight={400}
          circularCrop
        />
      )}

      {/* Avatar Preview + Caption Modal */}
      {showAvatarPreview && avatarPreviewUrl && (
        <div className="fixed inset-0 z-[130] flex items-center justify-center bg-black/60 backdrop-blur-sm">
          <div className="bg-card border border-border rounded-xl shadow-2xl w-[420px] max-w-[90vw] overflow-hidden">
            <div className="px-4 py-3 border-b border-border flex items-center justify-between">
              <span className="text-base font-semibold">Update profile picture</span>
              <Button type="button" variant="ghost" size="icon" onClick={handleAvatarPreviewCancel} aria-label="Close" className="h-8 w-8">
                <X />
              </Button>
            </div>
            <div className="p-5 flex flex-col items-center gap-3">
              <img referrerPolicy="no-referrer" loading="lazy" decoding="async" src={avatarPreviewUrl} alt="Preview" className="h-32 w-32 rounded-full object-cover border border-border" />
              <textarea
                value={avatarCaption}
                onChange={(e) => setAvatarCaption(e.target.value)}
                placeholder={t("ep.phCaption")}
                maxLength={200}
                rows={2}
                className="w-full rounded-md bg-transparent border border-border p-3 text-sm resize-none focus:border-primary outline-none transition-colors"
              />
              <span className="text-xs text-muted-foreground self-end -mt-1">{avatarCaption.length}/200</span>
            </div>
            <div className="px-4 py-3 border-t border-border flex items-center justify-end gap-2">
              <Button type="button" variant="ghost" size="sm" onClick={handleAvatarPreviewCancel}>Cancel</Button>
              <Button type="button" size="sm" onClick={handleAvatarConfirmUpload} disabled={uploadingAvatar}>
                {uploadingAvatar ? <Loader2 className="animate-spin" /> : <Camera />}
                {uploadingAvatar ? "Uploading…" : "Save & Post"}
              </Button>
            </div>
          </div>
        </div>
      )}
    </main>
  );
};

export default EditProfile;
