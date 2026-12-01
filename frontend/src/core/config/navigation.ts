/**
 * ─── Navigation Configuration (SSOT) ──────────────────────────────────────────
 * Central navigation routes, labels, emojis, badges, and aria attributes
 * shared between Desktop NavBar, Mobile Header Navigation, and Mobile BottomNav.
 */
import type { AdminTab, Page } from "@core/types";

export interface NavItemConfig {
  id: Page;
  label: string;
  shortLabel: string;
  emoji: string;
  ariaLabel: string;
  badge?: string;
}

export const PATIENT_NAV_ITEMS: readonly NavItemConfig[] = [
  {
    id: "home",
    label: "Home",
    shortLabel: "Home",
    emoji: "🏠",
    ariaLabel: "Navigate to Home",
  },
  {
    id: "about",
    label: "About Us",
    shortLabel: "About",
    emoji: "🌿",
    ariaLabel: "Navigate to About Us",
  },
  {
    id: "google-reviews",
    label: "Google Reviews",
    shortLabel: "Reviews",
    emoji: "⭐",
    ariaLabel: "Navigate to Google reviews",
  },
  {
    id: "appointments",
    label: "Book Appointment",
    shortLabel: "Book Appt.",
    emoji: "📅",
    ariaLabel: "Navigate to Appointments",
  },
  {
    id: "order-medicine",
    label: "Pharmacy",
    shortLabel: "Pharmacy",
    emoji: "💊",
    ariaLabel: "Navigate to Pharmacy",
  },
  {
    id: "visit-summary",
    label: "My Summary",
    shortLabel: "Summary",
    emoji: "📋",
    ariaLabel: "Navigate to Visit Summary",
  },
] as const;

export interface AdminNavItemConfig {
  id: AdminTab;
  tabs: readonly AdminTab[];
  shortLabel: string;
  emoji: string;
  ariaLabel: string;
}

export const ADMIN_NAV_ITEMS: readonly AdminNavItemConfig[] = [
  {
    id: "dashboard",
    tabs: ["dashboard"],
    shortLabel: "Admin",
    emoji: "🩺",
    ariaLabel: "Navigate to Doctor Practice Console",
  },
  {
    id: "appointments",
    tabs: ["appointments", "calendar"],
    shortLabel: "Appt.",
    emoji: "📅",
    ariaLabel: "Navigate to admin appointments",
  },
  {
    id: "patients",
    tabs: ["patients", "billing"],
    shortLabel: "Patients",
    emoji: "👥",
    ariaLabel: "Navigate to patient records",
  },
  {
    id: "inventory",
    tabs: ["inventory", "dispatches"],
    shortLabel: "Supplies",
    emoji: "📦",
    ariaLabel: "Navigate to medical supplies",
  },
  {
    id: "customization",
    tabs: ["customization"],
    shortLabel: "Settings",
    emoji: "⚙️",
    ariaLabel: "Navigate to customization",
  },
  {
    id: "team",
    tabs: ["team"],
    shortLabel: "Team",
    emoji: "🧑‍🤝‍🧑",
    ariaLabel: "Navigate to partner team",
  },
] as const;
