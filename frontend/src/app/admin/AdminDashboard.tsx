import React, { useState, useMemo } from "react";
import {
  useClinical,
  useAuth,
  useNavigation,
  useRequireRole,
  useScheduling,
  MEDICINE_CATALOGUE,
} from "../store";
import { useTenant } from "../../core/tenancy/branding/ThemeProvider";
import { Button } from "../../shared/ui";
import { DashboardErrorBoundary } from "../error/DashboardErrorBoundary";
import { MOCK_ACCOUNTS, MOCK_PATIENT_MEDIA as INITIAL_PATIENT_MEDIA } from "../../mocks";
import type {
  AdminTab,
  PatientClinicalMedia,
  UserProfile,
} from "@core/types";
import { HOSPITAL, DEFAULT_DOCTOR_TODOS, USE_MOCK_DATA } from "../../core/config";
import { formatDateTime } from "../../shared/utils/format";
import { useHospitalClock } from "../../core/timezone/useHospitalClock";
import { api } from "@app/api/apiServiceFacade";
import { auditService, sendCrashReport } from "../../core/observability";

import { OverviewTab } from "./OverviewTab";
import { AppointmentsTab } from "../../domains/scheduling/pages/AppointmentsTab";
import { PatientRecordsTab } from "../../domains/clinical-ehr/pages/PatientRecordsTab";
import { BillingTab as BillingInvoicesTab } from "../../domains/billing-finance/pages/BillingTab";
import { DispensaryInventoryTab } from "../../domains/dispensary-pharmacy/pages/DispensaryInventoryTab";
import { DispatchesTab } from "../../domains/dispensary-pharmacy/pages/DispatchesTab";
import { CalendarTab } from "../../domains/scheduling/pages/CalendarTab";
import { CustomizationTab } from "../../domains/tenant-governance/pages/CustomizationTab";
import { TeamManagementTab } from "./TeamManagementTab";
import { AIGovernance } from "./AIGovernance";
import { AdminModalOrchestrator } from "./AdminModalOrchestrator";
import { useAdminModals } from "./useAdminModals";
import { useMobileAdminTabScroll } from "./useMobileAdminTabScroll";
import { useRequisitionBatch } from "../../domains/dispensary-pharmacy/hooks/useRequisitionBatch";
import { usePartnerInventory } from "../../domains/dispensary-pharmacy/hooks/usePartnerInventory";
import type { DoctorTodoItem } from "./adminTypes";
import { UpdateDoctorModal } from "../../domains/tenant-governance/modals/UpdateDoctorModal";
import { updateHospitalTenantInRegistry } from "../../core/config/tenants";
import type { HospitalDoctor } from "@core/types/tenant";

export const AdminDashboard: React.FC = () => {
  // Enforce RBAC security boundary — throws RbacAccessError if role !== 'admin'
  useRequireRole("admin");

  const {
    visitSummaries,
    inventory,
    consultationInvoices,
    addVisitSummary,
    updateInventory,
    replaceInventory,
    postConsultationInvoice,
    confirmConsultationPayment,
    updateInvoiceTransactionRef,
    updateInvoiceStatus,
  } = useClinical();
  const {
    blockedDates,
    appointments,
    blockDate,
    blockDateRange,
    unblockDate,
    updateBlockedDate,
    updateAppointmentStatus,
    bookAppointment,
    recordAppointment,
    cancelAppointment,
  } = useScheduling();
  const { adminTab, setAdminTab } = useNavigation();
  const { authUser } = useAuth();
  const { tenant, setTenantId } = useTenant();
  const accountRole = authUser?.role === "super_admin"
    ? "Platform Administrator"
    : authUser?.tenant_role
      ? authUser.tenant_role.split("_").map((part) => part.charAt(0).toUpperCase() + part.slice(1)).join(" ")
      : "Partner Administrator";
  const canLoadInventory = Boolean(authUser && tenant.id &&
    (authUser.role === "super_admin" || authUser.hospital_id === tenant.id));
  const partnerInventory = usePartnerInventory(tenant.id, authUser?.id || "", !USE_MOCK_DATA && canLoadInventory);
  const visibleInventory = USE_MOCK_DATA ? inventory : partnerInventory.items;
  const inventoryReady = USE_MOCK_DATA || (canLoadInventory && partnerInventory.status === "ready");
  const inventoryError = !USE_MOCK_DATA && !canLoadInventory
    ? "Select the partner assigned to your account to view inventory."
    : partnerInventory.status === "error" ? partnerInventory.message : null;
  const [managingDoctors, setManagingDoctors] = useState(false);
  const [showAIGovernance, setShowAIGovernance] = useState(false);
  const refreshRoster = async () => {
    const updated = await api.platform.getHospital(tenant.id);
    updateHospitalTenantInRegistry(updated);
    setTenantId(updated.id);
  };
  const addDoctor = async (hospitalId: string, doctor: HospitalDoctor) => {
    await api.platform.createDoctor({ hospital_id: hospitalId, name: doctor.name, title: doctor.title,
      email: doctor.email, phone: doctor.phone, qualifications: doctor.qualifications,
      reg_no: doctor.regNo, experience_years: doctor.experienceYears, specialties: doctor.specialties,
      consultation_fee: doctor.consultationFee, availability: doctor.availability, calendar_id: doctor.calendarId });
    await refreshRoster();
  };
  const hospitalTime = useHospitalClock(tenant.hours?.timezone, tenant.locale);

  // Active Tab synchronized with AppContext (URL query param support)
  const activeTab: AdminTab = adminTab || "dashboard";
  const tabContentRef = useMobileAdminTabScroll(activeTab);
  const setActiveTab = (tab: AdminTab) => setAdminTab(tab);

  // ── Feedback Toasts & Notifications ──────────────────────────────────────────
  const [bookingSuccessMsg, setBookingSuccessMsg] = useState<string | null>(null);
  const [mediaSuccessMsg, setMediaSuccessMsg] = useState<string | null>(null);
  const [uploadPrescriptionSuccessMsg, setUploadPrescriptionSuccessMsg] = useState<string | null>(null);
  const [batchOrderSuccessMsg, setBatchOrderSuccessMsg] = useState<string | null>(null);

  const showBatchOrderSuccess = (msg: string) => {
    setBatchOrderSuccessMsg(msg);
    setTimeout(() => setBatchOrderSuccessMsg(null), 4000);
  };

  // ── Requisition & Logistics Management Hook ──────────────────────────────────
  const {
    requisitionBatch,
    setRequisitionBatch,
    pharmacyOrders,
    setPharmacyOrders,
    toggleAddToBatch,
    updateBatchQuantity,
    addAllLowStockToBatch,
    handleSimulateLogisticsScan,
    handleMarkDeliveredImmediately,
  } = useRequisitionBatch({
    inventory,
    updateInventory,
    onSuccessMsg: showBatchOrderSuccess,
  });

  // ── Modal State Orchestration Hook ───────────────────────────────────────────
  const modals = useAdminModals();

  // ── Patients & Clinical Media State ──────────────────────────────────────────
  const [patientMedia, setPatientMedia] = useState<PatientClinicalMedia[]>(USE_MOCK_DATA ? INITIAL_PATIENT_MEDIA : []);
  const [expandedPatientIds, setExpandedPatientIds] = useState<Set<string>>(() => new Set(["usr-001"]));

  // Sorted registered patient list (dynamically aggregated from live appointments, visit summaries, and accounts)
  const patientList = useMemo(() => {
    const map = new Map<string, UserProfile>();
    if (USE_MOCK_DATA) {
      Object.values(MOCK_ACCOUNTS)
        .map((acc) => acc.profile)
        .filter((prof) => prof.role === "patient")
        .forEach((p) => map.set(p.id, p));
    }
    // Include patients with active clinical files
    Object.entries(visitSummaries).forEach(([pid, file]) => {
      if (!map.has(pid)) {
        map.set(pid, {
          id: pid,
          name: file.patientName,
          initials: file.patientName.split(" ").map((n) => n[0]).join("").toUpperCase().slice(0, 2),
          email: `${pid}@example.com`,
          role: "patient",
          phone: "+91 98123 45678",
          address: { street: "", city: "", state: "", pincode: "" },
        });
      }
    });
    // Include patients with appointments
    appointments.forEach((apt) => {
      if (apt.patientId && !map.has(apt.patientId)) {
        map.set(apt.patientId, {
          id: apt.patientId,
          name: apt.patientName,
          initials: apt.patientName.split(" ").map((n) => n[0]).join("").toUpperCase().slice(0, 2),
          email: apt.patientEmail || "",
          role: "patient",
          phone: apt.patientPhone || "",
          address: { street: "", city: "", state: "", pincode: "" },
        });
      }
    });
    return Array.from(map.values()).sort((a, b) => a.id.localeCompare(b.id));
  }, [visitSummaries, appointments]);

  // ── Doctor's To-Do List State ────────────────────────────────────────────────
  const [todoList, setTodoList] = useState<DoctorTodoItem[]>([...DEFAULT_DOCTOR_TODOS]);

  return (
    <div className="space-y-6 animate-fadeIn">
      <div className="bg-gradient-to-r from-emerald-950 via-stone-900 to-emerald-900 text-white rounded-3xl p-6 card-shadow border border-emerald-800/40">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3.5">
            <div className="w-12 h-12 rounded-2xl bg-emerald-500/20 border border-emerald-400/40 flex items-center justify-center text-2xl shadow-inner">
              🔒
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="text-xl sm:text-2xl font-black tracking-tight">{tenant.name || HOSPITAL.NAME} Partner Console</h1>
                <span className="bg-emerald-500/30 text-emerald-200 border border-emerald-400/50 text-[10px] font-bold px-2.5 py-0.5 rounded-full uppercase">
                  {accountRole}
                </span>
              </div>
              <p className="text-emerald-200/90 text-xs mt-0.5">
                Signed in as {authUser?.name || "user"}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs">
            <Button variant="secondary" size="sm" onClick={() => setShowAIGovernance((open) => !open)}>
              {showAIGovernance ? "Close AI Governance" : "AI Governance"}
            </Button>
            <Button variant="secondary" size="sm" onClick={() => setManagingDoctors(true)}>Manage doctors</Button>
            <Button
              variant="primary"
              size="sm"
              onClick={() => modals.openUploadForPatient("usr-001")}
            >
              <span>📄</span> Upload Doctor Prescription
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={() => modals.setIsExcelSyncModalOpen(true)}
              className="bg-stone-800/90 hover:bg-stone-700 text-emerald-300 border-stone-600"
              title="Open Excel Spreadsheet Sync"
            >
              <span>📊</span> Excel Sync
            </Button>
          </div>
        </div>
      </div>

      {/* ── NOTIFICATIONS & TOASTS ── */}
      {(bookingSuccessMsg || mediaSuccessMsg || uploadPrescriptionSuccessMsg || batchOrderSuccessMsg) && (
        <div className="bg-emerald-950 border border-emerald-500/50 text-emerald-100 p-4 rounded-2xl shadow-xl flex items-center justify-between gap-3 animate-fadeIn">
          <div className="flex items-center gap-3">
            <span className="w-8 h-8 rounded-xl bg-emerald-500 text-stone-950 flex items-center justify-center font-bold text-sm">
              ✓
            </span>
            <p className="text-xs font-bold">
              {bookingSuccessMsg || mediaSuccessMsg || uploadPrescriptionSuccessMsg || batchOrderSuccessMsg}
            </p>
          </div>
          <button
            onClick={() => {
              setBookingSuccessMsg(null);
              setMediaSuccessMsg(null);
              setUploadPrescriptionSuccessMsg(null);
              setBatchOrderSuccessMsg(null);
            }}
            className="text-emerald-400 hover:text-white font-mono text-xs cursor-pointer px-2 py-1"
          >
            ✕
          </button>
        </div>
      )}

      {/* ── ACTIVE TAB RENDERING ── */}
      {showAIGovernance && <AIGovernance key={tenant.id} hospitalId={tenant.id} />}
      <div ref={tabContentRef} className="space-y-6">
      {!USE_MOCK_DATA && (activeTab === "dashboard" || activeTab === "inventory") && inventoryError && (
        <div role="alert" className="p-3 rounded-xl border border-rose-300 bg-rose-50 text-rose-800 text-xs">
          Inventory could not be loaded: {inventoryError}
        </div>
      )}
      <DashboardErrorBoundary dashboardName="Doctor Admin Portal" tabName={activeTab} key={activeTab}>
        {activeTab === "dashboard" && (
          <OverviewTab
            appointments={appointments}
            patientList={patientList}
            inventory={visibleInventory}
            inventoryReady={inventoryReady}
            inventoryReadOnly={!USE_MOCK_DATA}
            pharmacyOrders={pharmacyOrders}
            blockedDates={blockedDates}
            todoList={todoList}
            visitSummaries={visitSummaries}
            todayYMD={hospitalTime.todayYMD}
            formattedDate={hospitalTime.formattedDate}
            onSetActiveTab={setActiveTab}
            onOpenUploadForPatient={modals.openUploadForPatient}
            onOpenBatchModalWithLowStock={() => {
              addAllLowStockToBatch();
              modals.setIsBatchModalOpen(true);
            }}
            onOpenCreatePOModal={() => modals.setIsCreatePOModalOpen(true)}
            onOpenRequisitionBatchSingle={(item, qty) => {
              setRequisitionBatch([{ item, quantity: qty }]);
              modals.setIsBatchModalOpen(true);
            }}
            onStartConsultation={(apptId) => updateAppointmentStatus(apptId, "In Consultation")}
            onOpenVoiceStudioForUser={(user) => modals.setVoiceStudioPatient(user)}
            onToggleTodo={(id) =>
              setTodoList((prev) => prev.map((t) => (t.id === id ? { ...t, completed: !t.completed } : t)))
            }
            onAddTodo={(item) => setTodoList((prev) => [item, ...prev])}
            onDeleteTodo={(id) => setTodoList((prev) => prev.filter((t) => t.id !== id))}
            onSelectPatientInEhr={(patientId) => setExpandedPatientIds(new Set([patientId]))}
          />
        )}

        {activeTab === "appointments" && (
          <AppointmentsTab
            appointments={appointments}
            todayYMD={hospitalTime.todayYMD}
            onStatusChange={updateAppointmentStatus}
            onDoctorAssigned={recordAppointment}
            onOpenBookingModal={() => modals.setIsBookingModalOpen(true)}
            onOpenCancelModal={(id) => modals.setCancellingAppointmentId(id)}
            onOpenUploadPrescription={modals.openUploadForPatient}
            onNavigateToPatient={(patientId) => {
              setExpandedPatientIds(new Set([patientId]));
              setActiveTab("patients");
            }}
          />
        )}

        {activeTab === "patients" && (
          <PatientRecordsTab
            patientList={patientList}
            visitSummaries={visitSummaries}
            consultationInvoices={consultationInvoices}
            patientMedia={patientMedia}
            expandedPatientIds={expandedPatientIds}
            onToggleExpand={(id) => {
              setExpandedPatientIds((prev) => {
                const next = new Set(prev);
                if (next.has(id)) {
                  next.delete(id);
                } else {
                  next.add(id);
                  auditService.logAction("VIEWED_PATIENT_CHART", {
                    actorId: authUser?.id,
                    actorRole: authUser?.role,
                    targetPatientId: id,
                  });
                }
                return next;
              });
            }}
            onExpandAll={() => {
              setExpandedPatientIds(new Set(patientList.map((p) => p.id)));
              auditService.logAction("EXPAND_ALL_PATIENTS", {
                actorId: authUser?.id,
                actorRole: authUser?.role,
                details: { totalPatients: patientList.length },
              });
            }}
            onCollapseAll={() => setExpandedPatientIds(new Set())}
            onOpenPrescribeModal={(patient) => modals.setPrescribeModalPatient(patient)}
            onOpenVoiceStudio={(patient) => modals.setVoiceStudioPatient(patient)}
            onOpenPostFeeModal={(patient) => modals.setPostFeeModalPatient(patient)}
            onOpenUploadPrescription={(patientId) => modals.openUploadForPatient(patientId)}
            onOpenMediaUploadModal={(patientId) => modals.openMediaUpload(patientId)}
            onViewMedia={(media) => modals.setViewingMedia(media)}
            onOpenReconcileModal={(inv) => modals.setReconcilingInvoice(inv)}
            onConfirmPayment={confirmConsultationPayment}
            onUpdateInvoiceStatus={updateInvoiceStatus}
          />
        )}

        {activeTab === "billing" && (
          <BillingInvoicesTab
            invoices={consultationInvoices || []}
            patientList={patientList}
            onOpenReconcileModal={(inv) => modals.setReconcilingInvoice(inv)}
            onConfirmPayment={confirmConsultationPayment}
            onUpdateStatus={updateInvoiceStatus}
            onOpenPostFeeModal={(patient) => modals.setPostFeeModalPatient(patient)}
          />
        )}

        {activeTab === "inventory" && inventoryReady && (
          <DispensaryInventoryTab
            inventory={visibleInventory}
            readOnly={!USE_MOCK_DATA}
            requisitionBatch={requisitionBatch}
            onToggleAddToBatch={toggleAddToBatch}
            onUpdateBatchQuantity={updateBatchQuantity}
            onClearBatch={() => setRequisitionBatch([])}
            onOpenBatchModal={() => modals.setIsBatchModalOpen(true)}
            onOpenExcelModal={() => modals.setIsExcelSyncModalOpen(true)}
            onOpenCreatePOModal={() => modals.setIsCreatePOModalOpen(true)}
            onAddAllLowStock={addAllLowStockToBatch}
          />
        )}
        {activeTab === "inventory" && !inventoryReady && !inventoryError && (
          <p role="status">Loading partner inventory…</p>
        )}

        {activeTab === "dispatches" && (
          <DispatchesTab
            orders={pharmacyOrders}
            onOpenBatchModal={() => modals.setIsBatchModalOpen(true)}
            onInspectOrder={(order) => modals.setInspectingOrder(order)}
            onSimulateLogisticsScan={handleSimulateLogisticsScan}
            onMarkDeliveredImmediately={handleMarkDeliveredImmediately}
          />
        )}

        {activeTab === "calendar" && (
          <CalendarTab
            blockedDates={blockedDates}
            onBlockDate={(d, r, t, tc) => blockDate(d, r, t, tc)}
            onBlockDateRange={(s, e, r, t, tc) => blockDateRange(s, e, r, t, tc)}
            onUnblockDate={(id, date) => unblockDate(id, date)}
            onUpdateBlockedDate={(id, date, updates) => updates && updateBlockedDate({ id, date }, updates)}
          />
        )}

        {activeTab === "customization" && <CustomizationTab />}
        {activeTab === "team" && <TeamManagementTab key={tenant.id} hospitalId={tenant.id} />}
      </DashboardErrorBoundary>
      </div>

      {/* ── MODAL ORCHESTRATION LAYER ── */}
      <UpdateDoctorModal isOpen={managingDoctors} onClose={() => setManagingDoctors(false)} hospital={tenant}
        onCreateDoctor={addDoctor} onSaveDoctor={async (hospitalId, doctorId, doctor) => {
          const { id: _id, ...fields } = doctor;
          await api.platform.updateDoctor(hospitalId, doctorId, fields);
          await refreshRoster();
        }} />
      <AdminModalOrchestrator
        isBookingModalOpen={modals.isBookingModalOpen}
        onCloseBookingModal={() => modals.setIsBookingModalOpen(false)}
        onBookAppointment={async (apt) => {
          await bookAppointment(apt);
          setBookingSuccessMsg(`✓ Booked ${apt.type} for ${apt.patientName} on ${apt.date} at ${apt.time}`);
          setTimeout(() => setBookingSuccessMsg(null), 4000);
        }}

        cancellingAppointmentId={modals.cancellingAppointmentId}
        onCloseCancelModal={() => modals.setCancellingAppointmentId(null)}
        onConfirmCancelAppointment={cancelAppointment}

        prescribeModalPatient={modals.prescribeModalPatient}
        onClosePrescribeModal={() => modals.setPrescribeModalPatient(null)}
        onPrescribeRemedy={(patientId, newVisit, medicineId, customDosageNote) => {
          const medObj = MEDICINE_CATALOGUE.find((m) => m.id === medicineId);
          if (medObj) {
            if (!medObj.prescribedToPatientIds) medObj.prescribedToPatientIds = [];
            if (!medObj.prescribedToPatientIds.includes(patientId)) {
              medObj.prescribedToPatientIds.push(patientId);
            }
            medObj.doctorNote = `Prescribed by ${tenant.doctor?.name || HOSPITAL.DOCTOR_NAME}: ${customDosageNote}`;
          }
          addVisitSummary(patientId, newVisit);
        }}

        postFeeModalPatient={modals.postFeeModalPatient}
        onClosePostFeeModal={() => modals.setPostFeeModalPatient(null)}
        canOverrideInvoiceCurrency={
          tenant.featureLimits?.allowInvoiceCurrencyOverride === true &&
          (authUser?.role === "admin" || authUser?.role === "super_admin" ||
            (tenant.features.allowInvoiceCurrencyOverride === true &&
              authUser?.permissions?.includes("billing.currency.override") === true))
        }
        onPostInvoice={async (newInvoice) => {
          const savedInvoice = await api.invoices.create(newInvoice);
          postConsultationInvoice(savedInvoice);
        }}

        isUploadPrescriptionOpen={modals.isUploadPrescriptionOpen}
        onCloseUploadPrescription={() => modals.setIsUploadPrescriptionOpen(false)}
        uploadTargetPatientId={modals.uploadTargetPatientId}
        uploadChiefDiagnosis={modals.uploadChiefDiagnosis}
        onSavePrescription={(patientId, newVisit, attachment) => {
          addVisitSummary(patientId, newVisit);
          if (attachment) {
            setPatientMedia((prev) => [
              {
                id: `med-${Date.now().toString(36)}`,
                patientId,
                title: `Signed Prescription Slip: ${newVisit.chiefDiagnosis}`,
                category: "prescription",
                fileUrl: (attachment as any)?.url || (attachment as any)?.fileUrl,
                uploadDate: newVisit.visitDate,
                notes: `Doctor prescription with ${newVisit.prescribedRemedies.length} remedies.`,
                fileSize: "1.2 MB",
              },
              ...prev,
            ]);
          }
          setUploadPrescriptionSuccessMsg(`✓ Doctor Prescription issued for #${patientId}!`);
          setTimeout(() => setUploadPrescriptionSuccessMsg(null), 4000);
        }}

        isCreatePOModalOpen={modals.isCreatePOModalOpen}
        onCloseCreatePOModal={() => modals.setIsCreatePOModalOpen(false)}
        onDispatchPO={(newOrder) => {
          setPharmacyOrders((prev) => [newOrder, ...prev]);
          showBatchOrderSuccess(`✓ PO #${newOrder.id} dispatched via WhatsApp to ${newOrder.supplierSummary}!`);
        }}

        isBatchModalOpen={modals.isBatchModalOpen}
        onCloseBatchModal={() => modals.setIsBatchModalOpen(false)}
        requisitionBatch={requisitionBatch}
        onUpdateBatchQuantity={updateBatchQuantity}
        onToggleAddToBatch={toggleAddToBatch}
        onDispatchBatchOrder={(newOrder) => {
          setPharmacyOrders((prev) => [newOrder, ...prev]);
          setRequisitionBatch([]);
          showBatchOrderSuccess(`✓ Consolidated PO #${newOrder.id} dispatched successfully!`);
        }}

        inspectingOrder={modals.inspectingOrder}
        onCloseInspectingOrder={() => modals.setInspectingOrder(null)}

        isMediaUploadModalOpen={modals.isMediaUploadModalOpen}
        onCloseMediaUploadModal={() => modals.setIsMediaUploadModalOpen(false)}
        mediaTargetPatientId={modals.mediaTargetPatientId}
        onUploadMedia={(media) => {
          setPatientMedia((prev) => [media, ...prev]);
          setMediaSuccessMsg(`✓ Clinical ${media.category} attached to patient #${media.patientId}!`);
          setTimeout(() => setMediaSuccessMsg(null), 3500);
        }}

        viewingMedia={modals.viewingMedia}
        onCloseViewingMedia={() => modals.setViewingMedia(null)}

        reconcilingInvoice={modals.reconcilingInvoice}
        onCloseReconcilingInvoice={() => modals.setReconcilingInvoice(null)}
        onConfirmReconciliation={async (invoiceId, utrRef, isPaid) => {
          const timestamp = formatDateTime();
          if (isPaid) {
            updateInvoiceTransactionRef(invoiceId, utrRef);
          } else {
            confirmConsultationPayment(invoiceId, timestamp, utrRef);
          }
          try {
            await api.invoices.update(invoiceId, {
              status: "paid",
              paidAt: timestamp,
              transactionRef: utrRef,
            });
          } catch (err) {
            sendCrashReport(err instanceof Error ? err : new Error(String(err)));
            if (import.meta.env.DEV) {
              console.warn("Backend sync notice for invoice reconciliation:", err);
            }
          }
        }}

        isExcelSyncModalOpen={modals.isExcelSyncModalOpen}
        onCloseExcelSyncModal={() => modals.setIsExcelSyncModalOpen(false)}
        inventory={inventory}
        onSyncInventory={(updatedInventory) => {
          replaceInventory(updatedInventory);
        }}

        voiceStudioPatient={modals.voiceStudioPatient}
        onCloseVoiceStudio={() => modals.setVoiceStudioPatient(null)}

        patientList={patientList}
      />
    </div>
  );
};

export default AdminDashboard;
