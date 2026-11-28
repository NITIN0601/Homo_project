import React, { useState } from "react";

interface MfaVerificationFormProps {
  setupRequired: boolean;
  authenticatorSecret?: string;
  onVerify: (code: string) => Promise<void>;
}

export const MfaVerificationForm: React.FC<MfaVerificationFormProps> = ({
  setupRequired,
  authenticatorSecret,
  onVerify,
}) => {
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    setError(null);
    if (!/^\d{6}$/.test(code)) {
      setError("Enter the current 6-digit authenticator code.");
      return;
    }

    setLoading(true);
    try {
      await onVerify(code);
    } catch (verificationError) {
      setError(verificationError instanceof Error ? verificationError.message : "Authenticator verification failed.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-4" noValidate>
      <div className="space-y-1">
        <h2 className="text-sm font-bold text-stone-900">
          {setupRequired ? "Set up your authenticator app" : "Verify your identity"}
        </h2>
        <p className="text-xs text-stone-600">
          {setupRequired
            ? "Add this account in Microsoft Authenticator or another time-based authenticator, then enter its 6-digit code."
            : "Enter the current 6-digit code from your authenticator app."}
        </p>
      </div>

      {setupRequired && authenticatorSecret && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 space-y-1">
          <p className="text-[10px] font-bold uppercase tracking-wide text-emerald-900">
            Authenticator setup key
          </p>
          <code className="block break-all select-all text-xs font-mono text-emerald-950">
            {authenticatorSecret}
          </code>
          <p className="text-[10px] text-emerald-800">
            Keep this key private. In Microsoft Authenticator, add a time-based account and enter the key manually.
          </p>
        </div>
      )}

      {error && (
        <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
          {error}
        </p>
      )}

      <label className="block text-xs font-semibold text-stone-700">
        Authenticator code
        <input
          autoComplete="one-time-code"
          inputMode="numeric"
          pattern="[0-9]{6}"
          maxLength={6}
          value={code}
          onChange={(event) => setCode(event.target.value.replace(/\D/g, "").slice(0, 6))}
          className="mt-1 w-full rounded-xl border border-stone-200 bg-stone-50 px-3 py-2.5 font-mono text-sm tracking-[0.3em] focus:bg-white focus:outline-none focus:ring-2 focus:ring-emerald-500"
          aria-label="6-digit authenticator code"
        />
      </label>

      <button
        type="submit"
        disabled={loading || code.length !== 6}
        className="w-full rounded-xl bg-emerald-800 px-4 py-2.5 text-xs font-bold text-white transition-colors hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-50"
      >
        {loading ? "Verifying…" : setupRequired ? "Verify and finish setup" : "Verify and sign in"}
      </button>
    </form>
  );
};
