import React from "react";
import type { AdminCustomizationPolicy, HospitalFeatures } from "@core/types/tenant";
import { HOSPITAL_FEATURES, DOCTOR_PORTAL_FEATURES, PATIENT_PORTAL_FEATURES } from "../../../core/config/tenants/constants";

export const AdminCustomizationPolicyFields: React.FC<{
  value: AdminCustomizationPolicy;
  onChange: (value: AdminCustomizationPolicy) => void;
}> = ({ value, onChange }) => {
  const sections = [
    { key: "hospital", label: "Facility profile and legal text" },
    { key: "doctor", label: "Doctor profile" },
    { key: "branding", label: "Branding" },
  ] as const;
  const groups = [
    { label: "Facility services", features: HOSPITAL_FEATURES },
    { label: "Doctor capabilities", features: DOCTOR_PORTAL_FEATURES },
    { label: "Patient portal", features: PATIENT_PORTAL_FEATURES },
  ];

  const toggleFeature = (key: keyof HospitalFeatures, checked: boolean) => {
    onChange({
      ...value,
      features: checked ? [...value.features, key] : value.features.filter((item) => item !== key),
    });
  };

  const setGroup = (keys: readonly (keyof HospitalFeatures)[], selected: boolean) => {
    const remaining = value.features.filter((key) => !keys.includes(key));
    onChange({ ...value, features: selected ? [...remaining, ...keys] : remaining });
  };

  return (
    <fieldset className="space-y-3 rounded-2xl border border-indigo-200 bg-indigo-50 p-4">
      <legend className="font-bold text-sm text-indigo-950">Admin customization delegation</legend>
      <label className="flex items-center gap-2 text-sm font-semibold">
        <input type="checkbox" checked={value.enabled} onChange={(e) => onChange({ ...value, enabled: e.target.checked })} />
        Allow hospital admins to customize delegated options
      </label>
      <div className="grid gap-2 sm:grid-cols-2">
        {sections.map(({ key, label }) => (
          <label key={key} className="flex items-center gap-2 text-xs">
            <input
              type="checkbox"
              disabled={!value.enabled}
              checked={value.sections.includes(key)}
              onChange={(e) => onChange({
                ...value,
                sections: e.target.checked ? [...value.sections, key] : value.sections.filter((item) => item !== key),
              })}
            />
            {label}
          </label>
        ))}
      </div>
      <p className="text-xs text-stone-600">Admins can change only delegated features enabled by the super admin. Select entire groups or individual options.</p>
      {groups.map((group) => (
        <div key={group.label} className="space-y-2 rounded-xl border border-indigo-100 bg-white p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h4 className="text-xs font-bold">{group.label}</h4>
            <div className="flex gap-3 text-xs">
              <button type="button" disabled={!value.enabled} onClick={() => setGroup(group.features.map((feature) => feature.key), true)}>Select group</button>
              <button type="button" disabled={!value.enabled} onClick={() => setGroup(group.features.map((feature) => feature.key), false)}>Clear group</button>
            </div>
          </div>
          <div className="grid gap-2 sm:grid-cols-2">
          {group.features.map((feature) => (
          <label key={feature.key} className="flex items-center gap-2 text-xs">
            <input
              type="checkbox"
              disabled={!value.enabled}
              checked={value.features.includes(feature.key)}
              onChange={(e) => toggleFeature(feature.key, e.target.checked)}
            />
            {feature.label}
          </label>
          ))}
          </div>
        </div>
      ))}
    </fieldset>
  );
};
