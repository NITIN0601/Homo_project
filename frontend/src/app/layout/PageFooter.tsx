import React from "react";
import { useAuth, useNavigation, useScheduling } from "../store";
import { useTenant } from "../../core/tenancy/branding/ThemeProvider";
import { useHospital } from "../../core/tenancy/context/useHospital";
import { HOSPITAL } from "../../core/config";

/**
 * PageFooter — Clean footer strip structured with working hours on separate lines,
 * dedicated Contact & Email lines, and legal navigation.
 */
const CURRENT_YEAR = new Date().getFullYear();

const PageFooter: React.FC = () => {
  const { authUser } = useAuth();
  const { activePage, navigateTo } = useNavigation();
  const { sessionHours } = useScheduling();
  const { tenant } = useTenant();
  const hospital = useHospital();

  const doctorTitle = tenant?.doctor?.title || hospital.doctor?.title || HOSPITAL.DOCTOR_TITLE;
  const logoUrl = tenant?.branding?.logoUrl || hospital.logoUrl || HOSPITAL.LOGO_PATH;
  const hospitalName = tenant?.name || hospital.name || HOSPITAL.FULL_NAME;
  const mapsUrl = tenant?.contact?.mapsUrl || hospital.address.mapsUrl || HOSPITAL.ADDRESS.MAPS_URL;
  const addressDisplay = hospital.address.full || (
    tenant?.contact?.address
      ? [
          tenant.contact.address.street,
          tenant.contact.address.city,
          tenant.contact.address.state,
          tenant.contact.address.pincode,
        ].filter(Boolean).join(", ")
      : HOSPITAL.ADDRESS.FULL
  );
  const phoneDisplay = tenant?.contact?.phoneDisplay || hospital.phone || HOSPITAL.PHONE_DISPLAY;
  const phoneTel = tenant?.contact?.phone || hospital.phoneTel || HOSPITAL.PHONE_TEL;
  const emailDisplay = tenant?.contact?.email || hospital.email || HOSPITAL.SUPPORT_EMAIL;

  // 1. Dedicated Super Admin Enterprise Governance Footer
  if (activePage === "super-admin-dashboard" || authUser?.role === "super_admin") {
    return (
      <footer
        className="mt-12 py-6 border-t border-slate-800 bg-slate-900/90 text-stone-400 text-xs font-mono select-none"
        aria-label="Platform Governance Footer"
      >
        <div className="max-w-7xl mx-auto px-4 sm:px-6 flex flex-col sm:flex-row items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-stone-200 font-bold">
            <span className="text-indigo-400">⚡</span>
            <span>Platform Governance Console</span>
            <span className="text-stone-500 font-normal hidden sm:inline">· Multi-Tenant Hospital Infrastructure</span>
          </div>
          <div className="flex items-center gap-3 text-[11px] text-stone-400">
            <span>Partner administration</span>
          </div>
        </div>
      </footer>
    );
  }

  if (activePage === "admin-dashboard" && authUser?.role === "staff") {
    return (
      <footer className="mt-12 border-t border-stone-200 py-5 text-xs text-stone-500" aria-label="Staff workspace footer">
        <strong>{hospitalName}</strong> · Staff Workspace
      </footer>
    );
  }

  // 2. Dedicated Doctor / Hospital Admin Console Footer
  if (activePage === "admin-dashboard" || authUser?.role === "admin") {
    return (
      <footer
        className="mt-12 py-5 border-t border-stone-200 bg-stone-100/70 text-xs text-stone-500 select-none"
        aria-label="Doctor Console Footer"
      >
        <div className="max-w-7xl mx-auto px-4 sm:px-6 flex flex-col sm:flex-row items-center justify-between gap-2 text-stone-500">
          <p className="text-[11px] font-medium">
            🩺 <strong>{hospitalName}</strong> · Clinical Administration Console
          </p>
          <p className="text-[10px] text-stone-400 font-mono">
            Clinical Records &amp; Dispensary Management · Session: {authUser?.email || "Admin"}
          </p>
        </div>
      </footer>
    );
  }

  // 3. Centralized Patient & Consumer Hospital Footer
  return (
    <footer
      className="mt-10 border-t border-stone-200 bg-white/70 backdrop-blur-sm"
      aria-label="Page footer"
    >
      <div className="max-w-7xl mx-auto px-4 sm:px-6 py-6 space-y-4">
        {/* Row 1: Brand & Copyright (Left), Legal Navigation Links (Right on desktop, 2nd line on mobile) */}
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5">
          {/* Brand + copyright */}
          <div className="flex items-center gap-2.5">
            <img
              src={logoUrl}
              alt={`${hospitalName} Logo`}
              className="h-7 w-7 object-contain opacity-85"
              width={28}
              height={28}
              loading="lazy"
              decoding="async"
            />
            <div>
              <p className="text-xs font-extrabold text-stone-800 leading-none">
                {hospitalName}
              </p>
              <p className="text-[10px] text-stone-400 mt-0.5">
                © {CURRENT_YEAR} {hospitalName}. All rights reserved.
              </p>
            </div>
          </div>

          {/* Legal links: About Us | Privacy Policy | Terms of Service */}
          <nav
            className="flex items-center gap-4 text-xs font-medium text-stone-500"
            aria-label="Footer legal navigation"
          >
            <button
              onClick={() => navigateTo("about")}
              className="hover:text-stone-800 transition-colors cursor-pointer"
            >
              About Us
            </button>
            <button
              onClick={() => navigateTo("privacy-policy")}
              className="hover:text-stone-800 transition-colors cursor-pointer"
            >
              Privacy Policy
            </button>
            <button
              onClick={() => navigateTo("terms")}
              className="hover:text-stone-800 transition-colors cursor-pointer"
            >
              Terms of Service
            </button>
          </nav>
        </div>

        {/* Row 2: Consultation, Working Hours, Sunday, Contact & Email (Left) | Medical Disclaimer (Right on desktop, Bottom on mobile) */}
        <div className="flex flex-col md:flex-row md:items-start md:justify-between gap-3 pt-1 border-t border-stone-100">
          {/* Consultation, Timings, Contact & Email */}
          <div className="space-y-1 text-xs text-stone-600 leading-relaxed">
            <p className="text-stone-700">
              Consultation by <span className="font-semibold text-stone-800">{doctorTitle}</span>
            </p>
            <p className="text-stone-600">
              {sessionHours?.monSatSummary || "Mon – Sat (10:30 AM – 1:30 PM & 6:00 PM – 8:30 PM)"}
            </p>
            <p className="text-stone-600">
              {sessionHours?.sundaySummary || "Sunday: Prior Appointment Only"}
            </p>
            <div className="pt-0.5 space-y-0.5 text-stone-700">
              <p>
                <span className="font-medium">Location:</span>{" "}
                <a
                  href={mapsUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-stone-700 hover:text-emerald-800 hover:underline inline-flex items-baseline gap-1"
                  title="Open hospital location in Google Maps"
                >
                  <span>{addressDisplay}</span>
                  <svg xmlns="http://www.w3.org/2000/svg" width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="opacity-70 flex-shrink-0 self-center">
                    <path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" />
                    <polyline points="15 3 21 3 21 9" />
                    <line x1="10" y1="14" x2="21" y2="3" />
                  </svg>
                </a>
              </p>
              <p>
                <span className="font-medium">Contact:</span>{" "}
                <a href={`tel:${phoneTel}`} className="text-stone-700 hover:text-emerald-800 hover:underline">
                  {phoneDisplay}
                </a>
              </p>
              <p>
                <span className="font-medium">Email:</span>{" "}
                <a href={`mailto:${emailDisplay}`} className="text-stone-700 hover:text-emerald-800 hover:underline">
                  {emailDisplay}
                </a>
              </p>
            </div>
          </div>

          {/* Medical Disclaimer: Right side on desktop, stacked below on mobile */}
          <div className="md:max-w-xs text-left md:text-right pt-2 md:pt-0">
            <p className="text-[11px] text-stone-400 italic leading-relaxed">
              Homoeopathic remedies are not a substitute for emergency medical care. Always consult a qualified practitioner.
            </p>
          </div>
        </div>
      </div>
    </footer>
  );
};

export { PageFooter };
export default PageFooter;
