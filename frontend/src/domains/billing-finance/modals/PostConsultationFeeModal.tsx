import React, { useEffect, useState } from "react";
import type { UserProfile, ConsultationInvoice } from "@core/types";
import { useTenant } from "@core/tenancy";
import { HOSPITAL } from "../../../core/config";
import { formatCurrency, formatDateISO, formatDateTime } from "../../../shared/utils/format";
import { Modal, Button, Input, Textarea } from "../../../shared/ui";
import { countryCurrency, loadCurrencyCatalog, type CurrencyCatalog } from "../../../core/api/currencyCatalog";
import { currencyAmountFitsPrecision } from "../../../shared/utils/currency";

interface PostConsultationFeeModalProps {
  isOpen: boolean;
  patient: UserProfile | null;
  onClose: () => void;
  onPostInvoice: (invoice: ConsultationInvoice) => Promise<void>;
  canOverrideCurrency: boolean;
}

export const PostConsultationFeeModal: React.FC<PostConsultationFeeModalProps> = ({
  isOpen,
  patient,
  onClose,
  onPostInvoice,
  canOverrideCurrency,
}) => {
  const { tenant } = useTenant();
  const [feeAmount, setFeeAmount] = useState("");
  const [currency, setCurrency] = useState(tenant.currency);
  const [confirmed, setConfirmed] = useState(false);
  const [catalog, setCatalog] = useState<CurrencyCatalog | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [catalogError, setCatalogError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [feeType, setFeeType] = useState<ConsultationInvoice["consultationType"]>("In-Person Hospital Visit");
  const [feeDate, setFeeDate] = useState<string>(() => formatDateISO());
  const [feeNotes, setFeeNotes] = useState<string>("Comprehensive clinical consultation & case taking review");
  const [feeInitialStatus, setFeeInitialStatus] = useState<"pending" | "paid">("pending");
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    setCurrency(tenant.currency);
    setFeeAmount(tenant.doctor?.consultationFee == null ? "" : String(tenant.doctor.consultationFee));
    setConfirmed(false);
    setSuccessMessage(null);
    setError(null);
    setCatalogError(null);
    const controller = new AbortController();
    loadCurrencyCatalog(controller.signal).then(setCatalog).catch((err: unknown) => {
      if (!controller.signal.aborted) setCatalogError(err instanceof Error ? err.message : "Currency lookup unavailable.");
    });
    return () => controller.abort();
  }, [isOpen, patient?.id, tenant.id, tenant.currency, tenant.doctor?.consultationFee]);

  if (!patient) return null;

  const isDifferentCurrency = currency !== tenant.currency;
  const selectedCurrency = catalog?.currencies.find((item) => item.code === currency);
  const symbol = isDifferentCurrency ? selectedCurrency?.symbol : tenant.currencySymbol;
  const patientCurrency = patient.countryCode && catalog ? countryCurrency(catalog, patient.countryCode) : null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const amount = Number(feeAmount);
    if (!feeAmount.trim() || !Number.isFinite(amount) || amount <= 0 || amount > 10_000_000) {
      setError("Enter an amount greater than zero and at most 10,000,000.");
      return;
    }
    if (isDifferentCurrency && (!canOverrideCurrency || !confirmed || !selectedCurrency)) {
      setError("Select an available currency and confirm the manually entered amount.");
      return;
    }
    if (!selectedCurrency) {
      setError("Currency metadata is unavailable; reload before posting the invoice.");
      return;
    }
    if (!currencyAmountFitsPrecision(amount, selectedCurrency.fractionDigits)) {
      setError(`${currency} amounts support at most ${selectedCurrency.fractionDigits} decimal places.`);
      return;
    }
    if (submitting || successMessage) return;
    setSubmitting(true);
    setError(null);

    const newInvoice: ConsultationInvoice = {
      id: `inv-${Date.now().toString(36)}`,
      patientId: patient.id,
      patientName: patient.name,
      doctorName: tenant?.doctor?.title || HOSPITAL.DOCTOR_TITLE,
      visitDate: feeDate || formatDateISO(),
      amount,
      currency,
      currencySymbol: symbol,
      currencyAmountConfirmed: isDifferentCurrency && confirmed,
      consultationType: feeType,
      notes: feeNotes.trim() || "Consultation fee for clinical case analysis",
      status: feeInitialStatus,
      issuedAt: formatDateTime(),
      paidAt: feeInitialStatus === "paid" ? formatDateTime() : undefined,
      paymentMethod: feeInitialStatus === "paid" ? "cash" : undefined,
      transactionRef: feeInitialStatus === "paid" ? `CASH-REC-${Math.floor(100000 + Math.random() * 900000)}` : undefined,
    };

    try {
      await onPostInvoice(newInvoice);
      setSuccessMessage(`Consultation fee of ${formatCurrency(amount, currency, symbol)} posted for ${patient.name}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to post the invoice.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title="Post Consultation Fee"
      subtitle={`Patient: ${patient.name} (#${patient.id})`}
      size="md"
      footer={
        <div className="flex items-center justify-end gap-2 w-full">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={onClose}
          >
            Cancel
          </Button>
          <Button
            type="submit"
            form="post-fee-form"
            variant="primary"
            size="sm"
            disabled={submitting || Boolean(successMessage)}
            className="bg-amber-600 hover:bg-amber-700 text-white font-bold"
          >
            {submitting ? "Posting..." : "Post Fee Invoice"}
          </Button>
        </div>
      }
    >
      <form id="post-fee-form" onSubmit={handleSubmit} className="space-y-4 text-xs">
        {successMessage && (
          <div className="bg-emerald-100 border border-emerald-300 text-emerald-800 p-3 rounded-xl font-bold text-center animate-fadeIn">
            {successMessage}
          </div>
        )}
        {error && <p role="alert" className="text-red-700">{error}</p>}
        {catalogError && <p role="alert" className="text-red-700">Currency lookup failed: {catalogError}</p>}
        {patientCurrency && patientCurrency.code !== tenant.currency && (
          <p className="rounded-xl bg-amber-50 p-3 text-amber-900">
            Patient country suggests {patientCurrency.code}; facility currency is {tenant.currency}. Verify the appropriate currency and amount.
          </p>
        )}
        {canOverrideCurrency && (
          <div>
            <label htmlFor="invoice-currency" className="text-[10px] font-bold text-stone-500 uppercase">Invoice currency</label>
            <select id="invoice-currency" value={currency} disabled={!catalog || submitting || Boolean(successMessage)}
              onChange={(e) => { setCurrency(e.target.value); setFeeAmount(""); setConfirmed(false); }}
              className="w-full mt-1 border border-stone-200 rounded-xl px-3 py-2 bg-white">
              <option value={tenant.currency}>{tenant.currency} (facility default)</option>
              {catalog?.currencies.filter((item) => item.code !== tenant.currency).map((item) => (
                <option key={item.code} value={item.code}>{item.code} — {item.name}</option>
              ))}
            </select>
          </div>
        )}

        {/* Consultation Type */}
        <div>
          <label className="text-[10px] font-bold text-stone-500 uppercase tracking-wider block mb-1">
            Consultation Mode / Type
          </label>
          <div className="grid grid-cols-3 gap-2">
            {(["In-Person Hospital Visit", "Online Tele-Consultation", "Follow-up Review"] as const).map((type) => (
              <button
                key={type}
                type="button"
                onClick={() => setFeeType(type)}
                className={`p-2 rounded-xl text-[11px] font-bold border transition-all text-center cursor-pointer ${
                  feeType === type
                    ? "bg-amber-500 text-stone-950 border-amber-500 shadow-xs"
                    : "bg-stone-50 border-stone-200 text-stone-600 hover:bg-stone-100"
                }`}
              >
                {type === "In-Person Hospital Visit" ? "🏥 Hospital" : type === "Online Tele-Consultation" ? "🌐 Tele" : "🔄 Review"}
              </button>
            ))}
          </div>
        </div>

        {/* Fee Amount Selection with Quick Pills */}
        <div>
          <div className="flex items-center justify-between mb-1">
            <label className="text-[10px] font-bold text-stone-500 uppercase tracking-wider">
              Consultation Fee Amount ({currency} {symbol})
            </label>
            {!isDifferentCurrency && <span className="text-[10px] text-stone-400">Standard: {tenant.currencySymbol}{tenant.doctor.consultationFee}</span>}
          </div>

          <Input
            type="number"
            min={0.01}
            max={10_000_000}
            step="any"
            required
            value={feeAmount}
            onChange={(e) => { setFeeAmount(e.target.value); setConfirmed(false); }}
          />
          {isDifferentCurrency && (
            <label className="flex gap-2 mt-2 text-amber-900">
              <input type="checkbox" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} />
              I entered and verified the amount in {currency}. No exchange-rate conversion is performed.
            </label>
          )}
        </div>

        {/* Consultation / Visit Date */}
        <Input
          label="Consultation Date"
          type="date"
          required
          value={feeDate}
          onChange={(e) => setFeeDate(e.target.value)}
        />

        {/* Billing & Clinical Notes */}
        <Textarea
          label="Clinical Billing Notes (Shown to Patient)"
          rows={2}
          value={feeNotes}
          onChange={(e) => setFeeNotes(e.target.value)}
          placeholder="e.g. Classical case analysis, constitutional evaluation, and prescription review"
        />

        {/* Initial Settlement Status */}
        <div>
          <label className="text-[10px] font-bold text-stone-500 uppercase tracking-wider block mb-1">
            Initial Payment Status
          </label>
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => setFeeInitialStatus("pending")}
              className={`p-2.5 rounded-xl text-xs font-bold border transition-all text-center flex items-center justify-center gap-1.5 cursor-pointer ${
                feeInitialStatus === "pending"
                  ? "bg-amber-100 text-amber-900 border-amber-300 shadow-xs"
                  : "bg-stone-50 border-stone-200 text-stone-500 hover:bg-stone-100"
              }`}
            >
              <span>⏳</span> Awaiting Online Payment
            </button>
            <button
              type="button"
              onClick={() => setFeeInitialStatus("paid")}
              className={`p-2.5 rounded-xl text-xs font-bold border transition-all text-center flex items-center justify-center gap-1.5 cursor-pointer ${
                feeInitialStatus === "paid"
                  ? "bg-emerald-100 text-emerald-900 border-emerald-300 shadow-xs"
                  : "bg-stone-50 border-stone-200 text-stone-500 hover:bg-stone-100"
              }`}
            >
              <span>✓</span> Paid at Hospital Desk (Cash)
            </button>
          </div>
          <p className="text-[10px] text-stone-400 mt-1">
            {feeInitialStatus === "pending"
              ? "Patient will see an outstanding payment card upon login and can pay via UPI QR / Card / Netbanking."
              : "Marked as paid immediately. A hospital payment receipt will be generated for the patient."}
          </p>
        </div>
      </form>
    </Modal>
  );
};

export default PostConsultationFeeModal;
