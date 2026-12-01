import React, { useState, useRef, useEffect } from "react";
import { Modal } from "../../../shared/ui/Modal";
import { useAuth, useCart, useNavigation } from "@app/store";
import { useTenant } from "@core/tenancy";
import { MOCK_ACCOUNTS } from "../../../mocks";
import { USE_MOCK_DATA, HOSPITAL } from "../../../core/config";
import { api } from "@app/api/apiServiceFacade";
import type { UserProfile } from "@core/types";
import { UserProfileMenu } from "./UserProfileMenu";
import { LoginForm } from "./LoginForm";
import { MfaVerificationForm } from "./MfaVerificationForm";
import { RegisterForm, type RegisterFormData } from "./RegisterForm";
import { OtpVerificationView } from "./OtpVerificationView";

const getInitials = (name: string): string => {
  const parts = name.trim().split(" ");
  if (parts.length >= 2) return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  return name.slice(0, 2).toUpperCase();
};

export const AuthPanel: React.FC = () => {
  const { authUser, isAuthModalOpen, login, logout, closeAuthModal } = useAuth();
  const { setAdminTab, navigateTo } = useNavigation();
  const { toggleOrdersModal } = useCart();
  const { tenant } = useTenant();

  // Active Auth Tab: 'signin' | 'register'
  const [authTab, setAuthTab] = useState<"signin" | "register">("signin");
  const [loading, setLoading] = useState(false);
  const [pendingMfa, setPendingMfa] = useState<{
    token: string;
    setupRequired: boolean;
    authenticatorSecret?: string;
  } | null>(null);

  // OTP Verification state
  const [isOtpStep, setIsOtpStep]         = useState(false);
  const [generatedOtp, setGeneratedOtp]   = useState("584920");
  const [pendingRegisterData, setPendingRegisterData] = useState<RegisterFormData | null>(null);

  const emailRef = useRef<HTMLInputElement>(null);

  // Focus email input when panel opens
  useEffect(() => {
    if (isAuthModalOpen && !authUser) {
      setTimeout(() => emailRef.current?.focus(), 60);
    }
  }, [isAuthModalOpen, authUser]);


  // ── Handle Email/Password Login ──────────────────────────────────────────────
  const handleLogin = async (email: string, password: string): Promise<void> => {
    setLoading(true);

    if (!USE_MOCK_DATA) {
      try {
        const res = await api.auth.login(email.trim(), password);
        if (res.status === "mfa_required" || res.status === "mfa_setup_required") {
          const challengeToken = res.challenge_token || res.mfa_setup_token;
          if (!challengeToken) {
            throw new Error("The server did not return a valid authenticator challenge.");
          }
          setPendingMfa({
            token: challengeToken,
            setupRequired: res.status === "mfa_setup_required",
            authenticatorSecret: res.authenticator_secret,
          });
          setLoading(false);
          return;
        }
        if (!res.token) {
          throw new Error("The server did not return an authenticated session.");
        }
        login(res.profile);
        setLoading(false);
        return;
      } catch (err: any) {
        setLoading(false);
        throw new Error(err.message || "Invalid email or password.");
      }
    }

    // Mock Demo Mode
    await new Promise((r) => setTimeout(r, 400));
    const accountKey = email.trim().toLowerCase();
    const account = MOCK_ACCOUNTS[accountKey];
    if (!account || account.password !== password) {
      setLoading(false);
      throw new Error("Invalid email or password. Please try again.");
    }

    login(account.profile);
    setLoading(false);
  };

  const handleMfaVerification = async (code: string): Promise<void> => {
    if (!pendingMfa) {
      throw new Error("The authenticator challenge has expired. Sign in again.");
    }
    const res = await api.auth.verifyMfa(pendingMfa.token, code);
    if (!res.token) {
      throw new Error("Authenticator verification did not establish a session.");
    }
    login(res.profile);
    setPendingMfa(null);
    closeAuthModal();
  };

  // ── Handle Quick Demo Sign-In ───────────────────────────────────────────────
  const handleQuickDemoLogin = (email: string) => {
    if (!USE_MOCK_DATA) return;
    const acc = MOCK_ACCOUNTS[email];
    if (acc) {
      login(acc.profile);
      if (acc.profile.role === "super_admin") {
        navigateTo("super-admin-dashboard");
      } else if (acc.profile.role === "admin") {
        navigateTo("admin-dashboard");
      } else {
        navigateTo("home");
      }
      closeAuthModal();
    }
  };

  // ── Google OAuth Sign-In (Passwordless for Patients) ───────────────────────
  const handleGoogleSignIn = async (customEmail?: string, customName?: string): Promise<void> => {
    setLoading(true);
    try {
      const targetEmail = (customEmail || "patient.google@gmail.com").trim().toLowerCase();
      const targetName = (
        customName ||
        (targetEmail.includes("@") ? targetEmail.split("@")[0].replace(/[._]/g, " ") : "Google Patient")
      ).trim();

      const authRes = await api.auth.google({
        email: targetEmail,
        name: targetName,
        portal_intent: "patient",
        hospital_id: tenant.id || "default",
      });
      login(authRes.profile);
      closeAuthModal();
    } finally {
      setLoading(false);
    }
  };

  // ── Trigger OTP step from registration form ─────────────────────────────────
  const handleRequestOtp = (data: RegisterFormData) => {
    if (!USE_MOCK_DATA) return;
    setPendingRegisterData(data);
    const randomOtp = Math.floor(100000 + Math.random() * 900000).toString();
    setGeneratedOtp(randomOtp);
    setIsOtpStep(true);
  };

  // ── Verify OTP & Complete Registration ─────────────────────────────────────
  const handleVerifyOtpAndRegister = async (_otp: string): Promise<void> => {
    if (!pendingRegisterData) return;
    if (!USE_MOCK_DATA) {
      throw new Error("Registration is unavailable until email, phone, and MFA verification are configured.");
    }

    setLoading(true);
    await new Promise((r) => setTimeout(r, 400));

    const newProfile: UserProfile = {
      id: `usr-${Date.now()}`,
      name: pendingRegisterData.name,
      firstName: pendingRegisterData.firstName || undefined,
      middleName: pendingRegisterData.middleName || undefined,
      lastName: pendingRegisterData.lastName || undefined,
      initials: getInitials(pendingRegisterData.name),
      email: pendingRegisterData.email,
      role: "patient",
      phone: pendingRegisterData.phone || "+91 98765 00000",
      countryCode: pendingRegisterData.countryCode || undefined,
      address: {
        street: pendingRegisterData.street || "10 MG Road",
        city: pendingRegisterData.city || HOSPITAL.ADDRESS.CITY,
        state: HOSPITAL.ADDRESS.STATE,
        pincode: pendingRegisterData.pincode || HOSPITAL.ADDRESS.PINCODE,
      },
      savedUpiId: pendingRegisterData.upi || undefined,
      savedCards: pendingRegisterData.card
        ? [
            {
              id: `card-${Date.now()}`,
              cardHolder: pendingRegisterData.name,
              cardNumber: `**** **** **** ${pendingRegisterData.card.slice(-4)}`,
              brand: pendingRegisterData.card.startsWith("5") ? "Mastercard" : "Visa",
              expiry: "12/28",
              isDefault: true,
            },
          ]
        : undefined,
    };

    MOCK_ACCOUNTS[pendingRegisterData.email] = {
      password: pendingRegisterData.password,
      profile: newProfile,
    };

    login(newProfile);
    setIsOtpStep(false);
    setLoading(false);
  };

  const handleLogout = () => {
    logout();
    navigateTo("home");
  };

  if (!isAuthModalOpen) return null;

  return (
    <Modal
      isOpen={isAuthModalOpen}
      onClose={closeAuthModal}
      presentation="popover"
      title={authUser ? "Profile menu" : pendingMfa ? "Secure sign in" : "Sign in or register"}
      size="sm"
      className="max-w-sm sm:w-[350px]"
      headerActions={!authUser && !pendingMfa && (
            <div className="flex w-full border-b border-stone-200 bg-stone-50">
              <button
                type="button"
                onClick={() => setAuthTab("signin")}
                className={`flex-1 py-3 text-xs font-bold transition-all border-b-2 cursor-pointer ${
                  authTab === "signin" ? "border-emerald-600 text-emerald-800 bg-white" : "border-transparent text-stone-500 hover:text-stone-800"
                }`}
              >Sign In</button>
              <button
                type="button"
                onClick={() => setAuthTab("register")}
                className={`flex-1 py-3 text-xs font-bold transition-all border-b-2 cursor-pointer ${
                  authTab === "register" ? "border-emerald-600 text-emerald-800 bg-white" : "border-transparent text-stone-500 hover:text-stone-800"
                }`}
              >📝 Create Account</button>
            </div>
      )}
    >
        {authUser ? (
          <UserProfileMenu
            authUser={authUser}
            onLogout={handleLogout}
            onNavigate={navigateTo}
            onSetAdminTab={setAdminTab}
            onToggleOrders={toggleOrdersModal}
            onClose={closeAuthModal}
          />
        ) : (
            <div className="space-y-4">
              {pendingMfa ? (
                <MfaVerificationForm
                  setupRequired={pendingMfa.setupRequired}
                  authenticatorSecret={pendingMfa.authenticatorSecret}
                  onVerify={handleMfaVerification}
                />
              ) : authTab === "signin" ? (
                <LoginForm
                  emailInputRef={emailRef}
                  loading={loading}
                  onLogin={handleLogin}
                  onGoogleSignIn={() => handleGoogleSignIn()}
                  onSwitchToRegister={() => setAuthTab("register")}
                  onQuickDemoLogin={handleQuickDemoLogin}
                />
              ) : !USE_MOCK_DATA ? (
                <p role="alert" className="text-sm text-stone-700">
                  Registration is unavailable until email, phone, and MFA verification are configured.
                </p>
              ) : isOtpStep && pendingRegisterData ? (
                <OtpVerificationView
                  regEmail={pendingRegisterData.email}
                  generatedOtp={generatedOtp}
                  loading={loading}
                  onVerifyAndRegister={handleVerifyOtpAndRegister}
                  onResendOtp={() => {
                    const newOtp = Math.floor(100000 + Math.random() * 900000).toString();
                    setGeneratedOtp(newOtp);
                  }}
                  onBack={() => setIsOtpStep(false)}
                />
              ) : (
                <RegisterForm
                  onRequestOtp={handleRequestOtp}
                  onGoogleSignUp={(em?: string, nm?: string) => {
                    void handleGoogleSignIn(em, nm);
                  }}
                />
              )}
            </div>
        )}
    </Modal>
  );
};

export default AuthPanel;
