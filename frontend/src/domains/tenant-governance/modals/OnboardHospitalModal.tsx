import React, { useState, useMemo, useId } from "react";
import type { HospitalTenantConfig, HospitalDoctor, HospitalFeatures } from "@core/types/tenant";
import { Modal } from "../../../shared/ui/Modal";
import { Button } from "../../../shared/ui/Button";
import { useToast } from "@shared/ui";
import {
  sanitizeText,
  sanitizeAlphanumeric,
  sanitizeEmail,
  sanitizePhone,
  sanitizePincode,
  sanitizeArrayOfStrings,
} from "../../../core/security/sanitize";
import {
  DEFAULT_FACILITY_CONFIG,
  DEFAULT_DOCTOR_CONFIG,
  DEFAULT_NEW_TENANT_FEATURES,
  generateDefaultLegalTemplates,
  type ColorPreset,
} from "../../../core/config/tenants/constants";
import {
  inferTimezoneFromLocation,
  getTimezoneOffsetString,
  getTimezoneAbbreviation,
} from "../../../core/timezone";
import { countryCurrency, loadCurrencyCatalog, type CurrencyCatalog } from "../../../core/api/currencyCatalog";
import { currencyAmountFitsPrecision } from "../../../shared/utils/currency";
import type { OnboardFormState, OnboardHospitalModalProps } from "../model/onboardTypes";
import { FacilityBrandingStep } from "../components/FacilityBrandingStep";
import { FacilityDetailsStep } from "../components/FacilityDetailsStep";
import { DoctorCredentialsStep } from "../components/DoctorCredentialsStep";
import { FacilityScheduleStep } from "../components/FacilityScheduleStep";
import { FacilityGovernanceStep } from "../components/FacilityGovernanceStep";
import { FacilityLegalStep } from "../components/FacilityLegalStep";
import { GoogleReviewLinkFields } from "../components/GoogleReviewLinkFields";
import { isValidGoogleReviewUrl } from "../../../core/tenancy/googleReviewLinks";

export type { OnboardFormState, OnboardHospitalModalProps };

const getInitialFormState = (): OnboardFormState => {
  const defaultTemplates = generateDefaultLegalTemplates(
    "New Hospital Facility",
    "hospital",
    "Bengaluru",
    DEFAULT_FACILITY_CONFIG.defaultPhone,
    DEFAULT_FACILITY_CONFIG.defaultEmail
  );

  return {
    hospitalName: "",
    hospitalSlug: "",
    domain: "",
    facilityType: "hospital",
    tagline: "",
    phone: DEFAULT_FACILITY_CONFIG.defaultPhone,
    email: DEFAULT_FACILITY_CONFIG.defaultEmail,
    googleReviewUrl: "",
    googlePlaceId: "",
    country: "India",
    currencyOverride: "",
    holidayCountryId: "",
    holidayLanguageCode: "en",
    state: "Karnataka",
    city: "Bengaluru",
    street: DEFAULT_FACILITY_CONFIG.defaultStreet,
    pincode: "560003",
    timezone: "Asia/Kolkata",
    timezoneManualOverride: false,
    primaryColor: DEFAULT_FACILITY_CONFIG.defaultPrimaryColor,
    accentColor: DEFAULT_FACILITY_CONFIG.defaultAccentColor,
    logoUrl: DEFAULT_FACILITY_CONFIG.defaultLogoUrl || "/generic-hospital-logo.svg",
    bannerUrl: DEFAULT_FACILITY_CONFIG.defaultBannerUrl || "/assets/banner.jpg",
    aboutHospitalText: defaultTemplates.aboutHospitalText,
    termsConditionsText: "",
    privacyPolicyText: "",
    emergencyNotice: defaultTemplates.emergencyNotice,
    doctorName: "",
    doctorEmail: "",
    doctorPhone: DEFAULT_DOCTOR_CONFIG.defaultPhone,
    doctorTitle: DEFAULT_DOCTOR_CONFIG.defaultTitle,
    doctorQual: DEFAULT_DOCTOR_CONFIG.defaultQualifications,
    doctorRegNo: "",
    doctorExp: DEFAULT_DOCTOR_CONFIG.defaultExperienceYears,
    doctorSpecialties: DEFAULT_DOCTOR_CONFIG.defaultSpecialties,
    doctorBio: "",
    doctorFee: 750,
    morningHours: "10:00 AM – 01:30 PM",
    eveningHours: "05:00 PM – 08:30 PM",
    availableDays: "Monday – Saturday",
    sundayPolicy: "Prior Appointment Only",
    features: { ...DEFAULT_NEW_TENANT_FEATURES },
    adminCustomization: { enabled: false, sections: [], features: [] },
  };
};

const getFormStateFromTenant = (t: HospitalTenantConfig): OnboardFormState => {
  const facilityType: "hospital" | "clinic" = t.facilityType === "clinic" ? "clinic" : "hospital";
  const fallbackTemplates = generateDefaultLegalTemplates(
    t.name || "Hospital Facility",
    facilityType,
    t.contact?.address?.city || "Bengaluru",
    t.contact?.phone || DEFAULT_FACILITY_CONFIG.defaultPhone,
    t.contact?.email || DEFAULT_FACILITY_CONFIG.defaultEmail
  );

  return {
    hospitalName: t.name || "",
    hospitalSlug: t.id || "",
    domain: t.domain || "",
    facilityType,
    tagline: t.tagline || "",
    phone: t.contact?.phone || DEFAULT_FACILITY_CONFIG.defaultPhone,
    email: t.contact?.email || DEFAULT_FACILITY_CONFIG.defaultEmail,
    googleReviewUrl: t.contact?.googleReviewUrl || "",
    googlePlaceId: t.contact?.googlePlaceId || "",
    country: t.contact?.address?.country || "India",
    currencyOverride: t.currencyOverride === undefined ? t.currency || "" : t.currencyOverride || "",
    holidayCountryId: t.holidayCalendar?.countryId || "",
    holidayLanguageCode: t.holidayCalendar?.languageCode || "en",
    state: t.contact?.address?.state || "Karnataka",
    city: t.contact?.address?.city || "Bengaluru",
    street: t.contact?.address?.street || DEFAULT_FACILITY_CONFIG.defaultStreet,
    pincode: t.contact?.address?.pincode || "560003",
    timezone: t.hours?.timezone || "Asia/Kolkata",
    timezoneManualOverride: true,
    primaryColor: t.branding?.primaryColor || DEFAULT_FACILITY_CONFIG.defaultPrimaryColor,
    accentColor: t.branding?.accentColor || DEFAULT_FACILITY_CONFIG.defaultAccentColor,
    logoUrl: t.branding?.logoUrl || "/generic-hospital-logo.svg",
    bannerUrl: t.branding?.bannerUrl || "/assets/banner.jpg",
    aboutHospitalText: t.branding?.aboutHospitalText || fallbackTemplates.aboutHospitalText,
    termsConditionsText: t.legal?.termsConditionsText || "",
    privacyPolicyText: t.legal?.privacyPolicyText || "",
    emergencyNotice: t.legal?.emergencyNotice || fallbackTemplates.emergencyNotice,
    doctorName: t.doctor?.name || "",
    doctorEmail: t.doctor?.email || "",
    doctorPhone: t.doctor?.phone || DEFAULT_DOCTOR_CONFIG.defaultPhone,
    doctorTitle: t.doctor?.title || DEFAULT_DOCTOR_CONFIG.defaultTitle,
    doctorQual: t.doctor?.qualifications || DEFAULT_DOCTOR_CONFIG.defaultQualifications,
    doctorRegNo: t.doctor?.regNo || "",
    doctorExp: t.doctor?.experienceYears || DEFAULT_DOCTOR_CONFIG.defaultExperienceYears,
    doctorSpecialties: Array.isArray(t.doctor?.specialties)
      ? t.doctor.specialties.join(", ")
      : (t.doctor?.specialties || DEFAULT_DOCTOR_CONFIG.defaultSpecialties),
    doctorBio: t.doctor?.aboutText || "",
    doctorFee: t.doctor?.consultationFee || 750,
    morningHours: t.hours?.morningDisplay || "10:00 AM – 01:30 PM",
    eveningHours: t.hours?.eveningDisplay || "05:00 PM – 08:30 PM",
    availableDays: t.hours?.availableDays || "Monday – Saturday",
    sundayPolicy: (t.hours?.sundayPolicy as any) || "Prior Appointment Only",
    features: { ...t.features },
    adminCustomization: t.adminCustomization || { enabled: false, sections: [], features: [] },
  };
};

export const OnboardHospitalModal: React.FC<OnboardHospitalModalProps> = ({
  isOpen,
  onClose,
  existingSlugs,
  initialTenant,
  onOnboard,
}) => {
  const toast = useToast();
  const formId = useId();
  const isEditing = Boolean(initialTenant);
  const [form, setForm] = useState<OnboardFormState>(() =>
    initialTenant ? getFormStateFromTenant(initialTenant) : getInitialFormState()
  );
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [currencyCatalog, setCurrencyCatalog] = useState<CurrencyCatalog | null>(null);
  const [currencyError, setCurrencyError] = useState<string | null>(null);
  const [feeConfirmed, setFeeConfirmed] = useState(false);

  React.useEffect(() => {
    if (!isOpen) return;
    const controller = new AbortController();
    setCurrencyError(null);
    setCurrencyCatalog(null);
    loadCurrencyCatalog(controller.signal).then(setCurrencyCatalog).catch((error: unknown) => {
      if (!controller.signal.aborted) setCurrencyError(error instanceof Error ? error.message : "Currency lookup unavailable.");
    });
    return () => controller.abort();
  }, [isOpen]);

  // Sync form state when modal opens or initialTenant changes
  React.useEffect(() => {
    if (isOpen) {
      if (initialTenant) {
        setForm(getFormStateFromTenant(initialTenant));
      } else {
        setForm(getInitialFormState());
      }
    }
  }, [isOpen, initialTenant]);

  const detectedTz = useMemo(() => {
    return inferTimezoneFromLocation(form.country, form.state, form.city);
  }, [form.country, form.state, form.city]);

  const detectedCurrency = useMemo(() => {
    return currencyCatalog ? countryCurrency(currencyCatalog, form.country) : null;
  }, [currencyCatalog, form.country]);
  const selectedCurrency = form.currencyOverride
    ? currencyCatalog?.currencies.find((currency) => currency.code === form.currencyOverride) ?? null
    : detectedCurrency;
  const currencyChanged = Boolean(selectedCurrency && selectedCurrency.code !== (initialTenant?.currency || "INR"));
  React.useEffect(() => {
    setFeeConfirmed(false);
  }, [selectedCurrency?.code, form.doctorFee, isOpen]);

  const activeTimezoneDetails = useMemo(() => {
    const tz = form.timezone || detectedTz.timeZone;
    return {
      timeZone: tz,
      label: getTimezoneAbbreviation(tz),
      offset: getTimezoneOffsetString(tz),
    };
  }, [form.timezone, detectedTz]);

  const cleanSlug = useMemo(() => {
    return sanitizeAlphanumeric(form.hospitalSlug.toLowerCase(), true, 50).replace(/_/g, "-");
  }, [form.hospitalSlug]);

  const slugError = useMemo(() => {
    if (!cleanSlug) return null;
    if (isEditing && initialTenant && cleanSlug === initialTenant.id.toLowerCase()) return null;
    return existingSlugs.includes(cleanSlug) ? "A hospital with this slug already exists" : null;
  }, [cleanSlug, existingSlugs, isEditing, initialTenant]);

  const updateField = <K extends keyof OnboardFormState>(key: K, value: OnboardFormState[K]) => {
    setForm((prev) => ({ ...prev, [key]: value }));
  };

  const handleLocationChange = (field: "country" | "state" | "city", value: string) => {
    setForm((prev) => {
      const next = { ...prev, [field]: value };
      if (!prev.timezoneManualOverride) {
        const nextCountry = field === "country" ? value : prev.country;
        const nextState = field === "state" ? value : prev.state;
        const nextCity = field === "city" ? value : prev.city;
        const det = inferTimezoneFromLocation(nextCountry, nextState, nextCity);
        next.timezone = det.timeZone;
      }
      return next;
    });
  };

  const handleTimezoneChange = (tz: string) => {
    setForm((prev) => ({
      ...prev,
      timezone: tz,
      timezoneManualOverride: true,
    }));
  };

  const handleResetTimezoneToAuto = () => {
    setForm((prev) => ({
      ...prev,
      timezone: detectedTz.timeZone,
      timezoneManualOverride: false,
    }));
  };

  const handleApplyPreset = (preset: ColorPreset) => {
    setForm((prev) => ({
      ...prev,
      primaryColor: preset.primary,
      accentColor: preset.accent,
    }));
  };

  const handleFeatureToggle = (key: keyof HospitalFeatures, value: boolean) => {
    setForm((prev) => ({ ...prev, features: { ...prev.features, [key]: value } }));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    const cleanHospitalName = sanitizeText(form.hospitalName, 120);
    const cleanDocName = sanitizeText(form.doctorName, 120);
    const cleanDocEmail = sanitizeEmail(form.doctorEmail);

    if (!cleanHospitalName || !cleanSlug || !cleanDocName || !cleanDocEmail) {
      toast.error("Please fill in Hospital Name, Slug, Lead Doctor Name, and Doctor Email.");
      return;
    }

    if (!isEditing && existingSlugs.includes(cleanSlug)) {
      toast.error("A hospital with this slug already exists.");
      return;
    }
    if (slugError) {
      toast.error(slugError);
      return;
    }
    const tenantDomain = form.domain.trim().toLowerCase().replace(/\.$/, "");
    if (
      tenantDomain &&
      (tenantDomain.length > 253 ||
        !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*$/.test(tenantDomain))
    ) {
      toast.error("Enter a valid custom domain without a URL scheme or path.");
      return;
    }
    if (!isValidGoogleReviewUrl(form.googleReviewUrl)) {
      toast.error("Enter a valid HTTPS Google review link or leave it blank.");
      return;
    }
    if ((form.holidayCountryId.trim() && !/^[a-z0-9-]+$/.test(form.holidayCountryId.trim().toLowerCase())) ||
        !/^[a-z0-9-]+$/.test(form.holidayLanguageCode.trim().toLowerCase())) {
      toast.error("Enter a valid holiday feed override and language code.");
      return;
    }
    const effectiveCurrency = form.currencyOverride
      ? currencyCatalog?.currencies.find((currency) => currency.code === form.currencyOverride)
      : detectedCurrency;
    if (!effectiveCurrency) {
      toast.error("Select a currency override when automatic currency lookup is unavailable or ambiguous.");
      return;
    }
    if (currencyChanged && !feeConfirmed) {
      toast.error("Review and confirm the consultation fee in the selected facility currency.");
      return;
    }
    if (!Number.isFinite(form.doctorFee) || form.doctorFee <= 0 || form.doctorFee > 10_000_000) {
      toast.error("Enter a valid consultation fee.");
      return;
    }
    if (!currencyAmountFitsPrecision(form.doctorFee, effectiveCurrency.fractionDigits)) {
      toast.error(`${effectiveCurrency.code} amounts support at most ${effectiveCurrency.fractionDigits} decimal places.`);
      return;
    }

    setIsSubmitting(true);
    try {
      const effectiveTz = form.timezone || detectedTz.timeZone;
      const doctorConfig: HospitalDoctor = {
        id: `doc-${cleanSlug}-01`,
        name: cleanDocName,
        title: sanitizeText(form.doctorTitle, 80) || DEFAULT_DOCTOR_CONFIG.defaultTitle,
        qualifications: sanitizeText(form.doctorQual, 80) || DEFAULT_DOCTOR_CONFIG.defaultQualifications,
        experienceYears: Math.min(Math.max(Number(form.doctorExp) || DEFAULT_DOCTOR_CONFIG.defaultExperienceYears, 0), 70),
        regNo: sanitizeAlphanumeric(form.doctorRegNo, true, 50) || `MED-${cleanSlug.toUpperCase()}-001`,
        aboutText: sanitizeText(form.doctorBio, 500) || `Primary clinical lead and consultant for ${cleanHospitalName}.`,
        specialties: sanitizeArrayOfStrings(form.doctorSpecialties, 20, 50),
        phone: sanitizePhone(form.doctorPhone),
        email: cleanDocEmail,
        consultationFee: form.doctorFee,
        availability: {
          timezone: effectiveTz,
          days: form.availableDays,
          morningHours: form.morningHours,
          eveningHours: form.eveningHours,
          consultationFee: form.doctorFee,
        },
      };

      const newTenant: HospitalTenantConfig = {
        id: cleanSlug,
        slug: cleanSlug,
        domain: tenantDomain || undefined,
        subdomains: [cleanSlug],
        name: cleanHospitalName,
        facilityType: form.facilityType || "hospital",
        shortName: cleanHospitalName.split(" ")[0] || (form.facilityType === "clinic" ? "Clinic" : "Hospital"),
        tagline: sanitizeText(form.tagline, 150) || "Compassionate Healthcare with Clinical Precision",
        doctor: doctorConfig,
        doctors: [doctorConfig],
        specialties: doctorConfig.specialties,
        currency: effectiveCurrency.code,
        currencySymbol: effectiveCurrency.symbol,
        currencyOverride: form.currencyOverride || null,
        holidayCalendar: {
          countryId: form.holidayCountryId.trim().toLowerCase() || null,
          languageCode: form.holidayLanguageCode.trim().toLowerCase(),
        },
        hours: {
          timezone: effectiveTz,
          morningDisplay: form.morningHours,
          eveningDisplay: form.eveningHours,
          availableDays: form.availableDays,
          sundayPolicy: form.sundayPolicy,
          consultationSlotMinutes: 30,
        },
        contact: {
          phone: sanitizePhone(form.phone),
          phoneDisplay: sanitizePhone(form.phone),
          email: sanitizeEmail(form.email),
          emergencyPhone: sanitizePhone(form.phone),
          address: {
            street: sanitizeText(form.street, 150) || DEFAULT_FACILITY_CONFIG.defaultStreet,
            city: sanitizeText(form.city, 60),
            state: sanitizeText(form.state, 60) || DEFAULT_FACILITY_CONFIG.defaultState,
            pincode: sanitizePincode(form.pincode) || DEFAULT_FACILITY_CONFIG.defaultPincode,
            country: sanitizeText(form.country, 60) || "India",
          },
          mapsUrl: `https://maps.google.com/?q=${encodeURIComponent(`${cleanHospitalName} ${form.city}`)}`,
          googleReviewUrl: form.googleReviewUrl.trim(),
          googlePlaceId: form.googlePlaceId.trim(),
        },
        branding: {
          primaryColor: form.primaryColor,
          primaryDarkColor: DEFAULT_FACILITY_CONFIG.defaultDarkColor,
          accentColor: form.accentColor,
          neutralBg: "#fafaf9",
          cardRadius: DEFAULT_FACILITY_CONFIG.defaultCardRadius,
          buttonRadius: DEFAULT_FACILITY_CONFIG.defaultButtonRadius,
          logoUrl: form.logoUrl.trim() || DEFAULT_FACILITY_CONFIG.defaultLogoUrl,
          bannerUrl: form.bannerUrl.trim() || DEFAULT_FACILITY_CONFIG.defaultBannerUrl,
          fontSans: DEFAULT_FACILITY_CONFIG.defaultFontSans,
          aboutDocText: doctorConfig.aboutText,
          aboutHospitalText:
            sanitizeText(form.aboutHospitalText, 1000) ||
            `${cleanHospitalName} provides comprehensive patient consultations and evidence-based clinical care.`,
        },
        features: form.features,
        featureLimits: form.features,
        adminCustomization: form.adminCustomization,
        legal: {
          termsConditionsText: form.termsConditionsText,
          privacyPolicyText: form.privacyPolicyText,
          emergencyNotice: form.emergencyNotice,
          lastUpdated: new Date().toISOString(),
        },
      };

      await onOnboard(newTenant, doctorConfig, form.features);
      setForm(getInitialFormState());
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not save the hospital.");
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      size="lg"
      title={isEditing ? `✏️ Edit Hospital: ${initialTenant?.name}` : "Onboard New Hospital Facility"}
      subtitle={
        isEditing
          ? "Update hospital branding, lead physician credentials, and access permissions."
          : "Configure hospital branding, lead physician credentials, and access permissions."
      }
      footer={
        <>
          <Button type="button" variant="ghost" size="sm" onClick={onClose} disabled={isSubmitting}>
            Cancel
          </Button>
          <Button
            type="submit"
            form={formId}
            variant="primary"
            size="md"
            disabled={isSubmitting || !!slugError}
            className="bg-indigo-600 hover:bg-indigo-500 text-white cursor-pointer"
          >
            {isSubmitting
              ? isEditing ? "Saving Changes..." : "Provisioning & Emailing..."
              : isEditing ? "💾 Save Changes" : "Provision Hospital & Email Doctor →"}
          </Button>
        </>
      }
    >
      <form id={formId} onSubmit={handleSubmit} className="space-y-6 py-2">
        <FacilityDetailsStep
          form={form}
          updateField={updateField}
          handleLocationChange={handleLocationChange}
          handleTimezoneChange={handleTimezoneChange}
          handleResetTimezoneToAuto={handleResetTimezoneToAuto}
          detectedTz={detectedTz}
          detectedCurrency={detectedCurrency}
          currencyOptions={currencyCatalog?.currencies || []}
          countries={currencyCatalog?.countries || []}
          currencyError={currencyError}
          activeTimezoneDetails={activeTimezoneDetails}
          slugError={slugError}
          isEditing={isEditing}
        />

        <section className="space-y-3 rounded-2xl border border-stone-200 bg-white p-4">
          <div>
            <h3 className="text-sm font-bold text-stone-900">Google Business Profile</h3>
            <p className="mt-1 text-xs text-stone-500">
              Optional. Add the clinic-specific review link during onboarding.
            </p>
          </div>
          <GoogleReviewLinkFields
            reviewUrl={form.googleReviewUrl}
            placeId={form.googlePlaceId}
            onReviewUrlChange={(value) => updateField("googleReviewUrl", value)}
            onPlaceIdChange={(value) => updateField("googlePlaceId", value)}
          />
        </section>

        <FacilityScheduleStep
          form={form}
          updateField={updateField}
          activeTimezoneDetails={activeTimezoneDetails}
        />

        <DoctorCredentialsStep
          form={form}
          updateField={updateField}
          activeTimezoneDetails={activeTimezoneDetails}
          detectedCurrency={selectedCurrency}
        />
        {currencyChanged && (
          <label className="flex gap-2 rounded-xl bg-amber-50 p-3 text-xs text-amber-900">
            <input type="checkbox" checked={feeConfirmed} onChange={(e) => setFeeConfirmed(e.target.checked)} />
            I reviewed the consultation fee in {selectedCurrency?.code}. The amount was not converted.
          </label>
        )}

        <FacilityGovernanceStep
          form={form}
          handleFeatureToggle={handleFeatureToggle}
          updatePolicy={(policy) => updateField("adminCustomization", policy)}
        />

        <FacilityBrandingStep
          form={form}
          updateField={updateField}
          handleApplyPreset={handleApplyPreset}
        />

        <FacilityLegalStep
          form={form}
          updateField={updateField}
        />

      </form>
    </Modal>
  );
};
