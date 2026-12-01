import unittest
from concurrent.futures import ThreadPoolExecutor
from copy import deepcopy
from unittest.mock import patch

from core.security import create_access_token
from fastapi import FastAPI
from fastapi.testclient import TestClient
from routes import scheduling
from services.continuity_service import resolve_patient_doctor_continuity


class TestMultiDoctorScheduling(unittest.TestCase):
    def setUp(self):
        self.hospital = {
            "id": "clinic-a", "name": "Synthetic Clinic", "isActive": True,
            "hours": {"timezone": "Asia/Kolkata", "morningDisplay": "10:00 - 12:00",
                      "eveningDisplay": "17:00 - 18:00", "consultationSlotMinutes": 30},
            "legal": {"termsConditionsText": "Clinic A terms", "privacyPolicyText": "Clinic A privacy"},
        }
        self.doctors = [
            {"id": "doctor-a", "hospitalId": "clinic-a", "name": "Physician A", "isActive": True},
            {"id": "doctor-b", "hospitalId": "clinic-a", "name": "Physician B", "isActive": True},
        ]
        self.appointments = []
        self.blocks = []
        self.patches = [
            patch("services.hospital_service.get_hospital", side_effect=self.get_hospital),
            patch("services.doctor_service.get_all_doctors", side_effect=lambda: deepcopy(self.doctors)),
            patch.object(scheduling, "get_all_appointments", side_effect=lambda **kw: deepcopy(self.appointments)),
            patch.object(scheduling, "save_appointment", side_effect=self.save),
            patch.object(scheduling, "sync_appointment_to_supabase", return_value=None),
            patch.object(scheduling, "get_all_blocked_dates", side_effect=lambda **kw: deepcopy(self.blocks)),
            patch.object(scheduling, "save_blocked_dates", side_effect=self.save_blocks),
            patch.object(scheduling, "send_appointment_confirmation", return_value={"success": True, "status": "simulated"}),
            patch.object(scheduling, "send_appointment_whatsapp_notification", return_value={"success": True, "status": "simulated"}),
        ]
        for item in self.patches:
            item.start()
            self.addCleanup(item.stop)
        app = FastAPI()
        app.include_router(scheduling.router)
        self.client = TestClient(app)
        self.headers = {"Authorization": "Bearer " + create_access_token(
            {"id": "staff-a", "role": "admin", "hospital_id": "clinic-a"})}

    def get_hospital(self, hospital_id):
        return {**self.hospital, "id": hospital_id}

    def save(self, appointment):
        self.appointments[:] = [a for a in self.appointments if a["id"] != appointment["id"]]
        self.appointments.append(deepcopy(appointment))
        return deepcopy(self.appointments)

    def save_blocks(self, blocks):
        self.blocks[:] = deepcopy(blocks)
        return deepcopy(self.blocks)

    def test_appointment_lists_require_matching_staff_tenant_even_for_default(self):
        @self.client.app.middleware("http")
        async def tenant_header(request, call_next):
            request.state.hospital_id = request.headers.get("X-Hospital-ID")
            return await call_next(request)

        appointments = [
            {"id": "default-record", "hospitalId": "default", "patientId": "patient-a"},
            {"id": "other-record", "hospitalId": "clinic-b", "patientId": "patient-a"},
            {"id": "unassigned-record"},
        ]
        users = (
            ({"role": "admin", "hospital_id": "default"}, 200, ["default-record"]),
            ({"role": "staff", "hospital_id": "default", "permissions": ["appointments.read"]}, 200, ["default-record"]),
            ({"role": "admin", "hospital_id": "clinic-b"}, 200, ["other-record"]),
            ({"role": "patient", "id": "patient-a", "hospital_id": "default"}, 200, ["default-record"]),
            ({"role": "admin"}, 403, None),
        )
        with patch.object(scheduling, "fetch_appointments_from_supabase", return_value=appointments), \
             patch.object(scheduling, "save_appointment"):
            for user, expected_status, expected in users:
                with self.subTest(user=user):
                    headers = {"Authorization": "Bearer " + create_access_token(user), "X-Hospital-ID": "clinic-b"}
                    response = self.client.get("/appointments", headers=headers)
                    self.assertEqual(response.status_code, expected_status)
                    if expected is not None:
                        self.assertEqual([item["id"] for item in response.json()], expected)

    def block(self, doctor_id="doctor-a", **overrides):
        return self.client.post("/blocked-dates", headers=self.headers, json=[{
            "hospitalId": "clinic-a", "doctorId": doctor_id, "date": "2099-11-25",
            "reason": "Synthetic leave", "allDay": True, **overrides,
        }])

    def test_calendar_block_closes_only_selected_doctor_and_can_be_removed(self):
        self.blocks.append({"id": "foreign", "hospitalId": "clinic-b", "date": "2099-11-25", "allDay": True})
        response = self.block()
        self.assertEqual(response.status_code, 200)
        self.assertEqual(self.book("doctor-a").status_code, 409)
        self.assertEqual(self.book("doctor-b").status_code, 200)
        block_id = response.json()[0]["id"]
        self.assertEqual(self.client.delete(f"/blocked-dates/{block_id}", headers=self.headers).status_code, 200)
        self.assertEqual(self.book("doctor-a").status_code, 200)
        self.assertEqual(self.blocks, [{"id": "foreign", "hospitalId": "clinic-b", "date": "2099-11-25", "allDay": True}])

    def test_calendar_writes_and_private_notices_are_partner_scoped(self):
        self.assertEqual(self.block(hospitalId="clinic-b").status_code, 403)
        self.assertEqual(self.block("unknown").status_code, 404)
        self.assertEqual(self.block().status_code, 200)
        self.assertEqual(self.client.get("/blocked-dates").json(), [])
        foreign = {"Authorization": "Bearer " + create_access_token(
            {"id": "staff-b", "role": "admin", "hospital_id": "clinic-b"})}
        block_id = self.blocks[0]["id"]
        self.assertEqual(self.client.delete(f"/blocked-dates/{block_id}", headers=foreign).status_code, 403)
        self.assertEqual(self.client.patch(f"/blocked-dates/{block_id}", headers=foreign,
            json={"reason": "Changed", "type": "ooo"}).status_code, 403)
        self.assertEqual(self.client.get("/blocked-dates", headers=foreign).json(), [])

    def test_selected_partial_slots_do_not_close_gaps_or_other_doctors(self):
        self.assertEqual(self.block(allDay=False, slots=["10:00", "11:00"],
                                   startTime="10:00", endTime="11:00").status_code, 200)
        self.assertEqual(self.book("doctor-a", slot="10:00").status_code, 409)
        self.assertEqual(self.book("doctor-a", slot="11:00").status_code, 409)
        self.assertEqual(self.book("doctor-a", slot="10:30").status_code, 200)
        self.assertEqual(self.book("doctor-b", slot="10:00").status_code, 200)

    def test_blocking_preserves_existing_bookings_and_reserved_capacity(self):
        self.book("doctor-a")
        self.assertEqual(self.block().status_code, 409)
        self.assertEqual(self.blocks, [])
        self.appointments.clear()
        self.book()
        self.assertEqual(self.block().status_code, 200)
        self.assertEqual(self.block("doctor-b").status_code, 409)
        self.assertEqual(len(self.blocks), 1)

    def test_calendar_date_range_is_atomic_when_a_date_conflicts(self):
        self.book("doctor-a")
        response = self.client.post("/blocked-dates", headers=self.headers, json=[
            {"hospitalId": "clinic-a", "doctorId": "doctor-a", "date": date, "reason": "Synthetic leave"}
            for date in ["2099-11-24", "2099-11-25"]
        ])
        self.assertEqual(response.status_code, 409)
        self.assertEqual(self.blocks, [])
        self.assertEqual(self.block(date="2099-02-30").status_code, 422)
        self.assertEqual(self.block(allDay=False, slots=[], startTime="11:00", endTime="10:00").status_code, 422)

    def test_partial_windows_close_every_overlapping_slot(self):
        self.assertEqual(self.block(allDay=False, startTime="10:15", endTime="10:45").status_code, 200)
        self.assertEqual(self.book("doctor-a", slot="10:00").status_code, 409)
        self.assertEqual(self.book("doctor-a", slot="10:30").status_code, 409)
        self.assertEqual(self.book("doctor-a", slot="11:00").status_code, 200)
        self.assertEqual(self.book("doctor-b", slot="10:00").status_code, 200)

    def test_calendar_requires_a_valid_facility_timezone(self):
        for timezone in (None, "Invalid/Timezone"):
            with self.subTest(timezone=timezone):
                self.hospital["hours"]["timezone"] = timezone
                self.assertEqual(self.block().status_code, 422)
                self.assertEqual(self.blocks, [])

    def test_blocks_respect_long_appointments_and_pending_reservations(self):
        self.book("doctor-a")
        self.appointments[0]["end_time"] = "2099-11-25T11:30:00+05:30"
        self.assertEqual(self.block(allDay=False, slots=["11:00"]).status_code, 409)
        self.appointments.clear()
        self.book()
        self.appointments[0]["end_time"] = "2099-11-25T11:30:00+05:30"
        response = self.client.post("/blocked-dates", headers=self.headers, json=[
            {"hospitalId": "clinic-a", "doctorId": doctor, "date": "2099-11-25", "reason": "Synthetic leave",
             "allDay": False, "slots": ["11:00"]} for doctor in ["doctor-a", "doctor-b"]
        ])
        self.assertEqual(response.status_code, 409)
        self.assertEqual(self.blocks, [])

    def book(self, doctor_id=None, hospital_id="clinic-a", slot="10:00"):
        return self.client.post("/appointments", headers=self.headers, json={
            "hospitalId": hospital_id, "doctorId": doctor_id,
            "patientName": "Synthetic Patient", "patientEmail": "patient@example.test",
            "patientPhone": "+15550100", "date": "2099-11-25", "slot": slot,
        })

    def test_independent_doctors_can_share_a_slot_but_one_doctor_cannot(self):
        self.assertEqual(self.book("doctor-a").status_code, 200)
        self.assertEqual(self.book("doctor-b").status_code, 200)
        self.assertEqual(self.book("doctor-a").status_code, 409)

    def test_unassigned_bookings_reserve_capacity_and_staff_assigns_a_doctor(self):
        first = self.book()
        self.assertEqual(first.status_code, 200)
        appointment = first.json()
        self.assertIsNone(appointment.get("doctorId"))
        self.assertEqual(appointment["status"], "Pending")
        self.assertEqual(self.book().status_code, 200)
        self.assertEqual(self.book().status_code, 409)
        assigned = self.client.put(f"/appointments/{appointment['id']}/doctor",
                                   headers=self.headers, json={"doctor_id": "doctor-b"})
        self.assertEqual(assigned.status_code, 200)
        self.assertEqual(assigned.json()["doctorId"], "doctor-b")
        self.assertEqual(assigned.json()["status"], "Confirmed")

    def test_cross_hospital_and_inactive_doctors_are_rejected(self):
        self.assertEqual(self.book("doctor-a", "clinic-b").status_code, 403)
        self.doctors[0]["isActive"] = False
        self.assertEqual(self.book("doctor-a").status_code, 404)

    def test_assignment_is_scoped_and_cannot_double_book(self):
        assigned = self.book("doctor-a").json()
        pending = self.book().json()
        response = self.client.put(f"/appointments/{pending['id']}/doctor",
                                   headers=self.headers, json={"doctor_id": "doctor-a"})
        self.assertEqual(response.status_code, 409)
        foreign = {"Authorization": "Bearer " + create_access_token(
            {"id": "staff-b", "role": "admin", "hospital_id": "clinic-b"})}
        self.assertEqual(self.client.put(f"/appointments/{assigned['id']}/doctor",
                         headers=foreign, json={"doctor_id": "doctor-b"}).status_code, 403)

    def test_public_availability_contains_capacity_not_patient_information(self):
        self.book("doctor-a")
        response = self.client.get("/scheduling/availability",
                                   params={"hospital_id": "clinic-a", "date": "2099-11-25"})
        self.assertEqual(response.status_code, 200)
        slot = next(s for s in response.json()["slots"] if s["slot"] == "10:00")
        self.assertEqual(slot["available_doctor_ids"], ["doctor-b"])
        self.assertEqual(slot["available_capacity"], 1)
        self.assertNotIn("reserved_count", slot)
        self.assertNotIn("remaining_doctor_ids", slot)
        self.assertNotIn("patient", response.text.lower())

    def test_doctor_leave_and_cancelled_bookings_do_not_block_colleagues(self):
        self.doctors[0]["availability"] = {"schedule": {"holidays": ["2099-11-25"]}}
        self.assertEqual(self.book("doctor-a").status_code, 409)
        self.assertEqual(self.book("doctor-b").status_code, 200)
        self.appointments[0]["status"] = "Cancelled"
        self.assertEqual(self.book("doctor-b").status_code, 200)

    def test_guest_reservation_has_no_implicit_primary_doctor(self):
        policies = self.client.get("/hospitals/clinic-a/booking-policies").json()
        with patch.object(scheduling, "resolve_patient_doctor_continuity", return_value={"status": "new_patient"}):
            response = self.client.post("/book-appointment", json={
                "hospital_id": "clinic-a", "user_name": "Synthetic Guest",
                "user_email": "guest@example.test", "user_phone": "+15550123",
                "start_time": "2099-11-25T10:00:00+05:30", "end_time": "2099-11-25T10:30:00+05:30",
                "policy_acceptance": {"version": policies["version"], "terms_accepted": True, "privacy_accepted": True},
            })
        self.assertEqual(response.status_code, 201)
        self.assertEqual(response.json()["appointment"]["status"], "Pending")
        self.assertIsNone(response.json()["appointment"]["doctorId"])
        self.assertEqual(response.json()["appointment"]["patientPhone"], "+15550123")
        self.assertEqual(response.json()["calendar_event"]["status"], "awaiting_doctor_assignment")
        evidence = self.appointments[0]["policyAcceptance"]
        self.assertEqual(evidence["version"], policies["version"])
        self.assertEqual(evidence["terms"], "Clinic A terms")
        self.assertEqual(evidence["privacy"], "Clinic A privacy")
        self.assertTrue(evidence["accepted_at"].endswith("+00:00"))

    def test_guest_requires_both_current_tenant_policies(self):
        response = self.client.get("/hospitals/clinic-a/booking-policies")
        self.assertEqual(response.headers["cache-control"], "no-store")
        version = response.json()["version"]
        payload = {
            "hospital_id": "clinic-a", "user_name": "Synthetic Guest",
            "user_email": "guest@example.test",
            "start_time": "2099-11-25T10:00:00+05:30", "end_time": "2099-11-25T10:30:00+05:30",
        }
        self.assertEqual(self.client.post("/book-appointment", json=payload).status_code, 422)
        payload["policy_acceptance"] = {"version": version, "terms_accepted": True, "privacy_accepted": False}
        self.assertEqual(self.client.post("/book-appointment", json=payload).status_code, 422)
        payload["policy_acceptance"]["privacy_accepted"] = True
        self.hospital["legal"]["termsConditionsText"] = "Updated terms"
        self.assertEqual(self.client.post("/book-appointment", json=payload).status_code, 412)
        foreign_version = self.client.get("/hospitals/clinic-b/booking-policies").json()["version"]
        payload["policy_acceptance"]["version"] = foreign_version
        self.assertEqual(self.client.post("/book-appointment", json=payload).status_code, 412)
        self.hospital["legal"]["privacyPolicyText"] = "   "
        self.assertEqual(self.client.get("/hospitals/clinic-a/booking-policies").status_code, 503)
        self.assertEqual(self.client.post("/book-appointment", json=payload).status_code, 503)
        self.assertEqual(self.appointments, [])

    def test_signed_in_acceptance_is_scoped_and_reused_until_policies_change(self):
        headers = {"Authorization": "Bearer " + create_access_token({
            "id": "patient-a", "role": "patient", "hospital_id": "clinic-a", "email": "patient@example.test",
        })}
        other_headers = {"Authorization": "Bearer " + create_access_token({
            "id": "patient-b", "role": "patient", "hospital_id": "clinic-a", "email": "patient@example.test",
        })}
        other_tenant_headers = {"Authorization": "Bearer " + create_access_token({
            "id": "patient-a", "role": "patient", "hospital_id": "clinic-b", "email": "patient@example.test",
        })}
        endpoint = "/hospitals/clinic-a/booking-policies"
        initial = self.client.get(endpoint, headers=headers).json()
        self.assertFalse(initial["already_accepted"])
        payload = {
            "hospital_id": "clinic-a", "user_name": "Synthetic Patient",
            "user_email": "patient@example.test",
            "start_time": "2099-11-25T10:00:00+05:30", "end_time": "2099-11-25T10:30:00+05:30",
        }
        with patch.object(scheduling, "resolve_patient_doctor_continuity", return_value={"status": "new_patient"}):
            self.assertEqual(self.client.post("/book-appointment", headers=headers, json=payload).status_code, 422)
            payload["policy_acceptance"] = {"version": initial["version"], "terms_accepted": True, "privacy_accepted": True}
            self.assertEqual(self.client.post("/book-appointment", headers=headers, json=payload).status_code, 201)
            evidence = self.appointments[0]["policyAcceptance"]
            self.assertEqual(evidence["accepted_by"], "patient-a")
            self.assertTrue(self.client.get(endpoint, headers=headers).json()["already_accepted"])
            self.assertFalse(self.client.get(endpoint, headers=other_headers).json()["already_accepted"])
            self.assertFalse(self.client.get(endpoint).json()["already_accepted"])
            self.assertFalse(self.client.get("/hospitals/clinic-b/booking-policies", headers=other_tenant_headers).json()["already_accepted"])
            del payload["policy_acceptance"]
            self.assertEqual(self.client.post("/book-appointment", headers=other_headers, json=payload).status_code, 422)
            payload["start_time"] = "2099-11-25T10:30:00+05:30"
            payload["end_time"] = "2099-11-25T11:00:00+05:30"
            self.assertEqual(self.client.post("/book-appointment", headers=headers, json=payload).status_code, 201)
            self.assertEqual(self.appointments[1]["policyAcceptance"], evidence)
            self.hospital["legal"]["privacyPolicyText"] = "Changed privacy"
            self.assertFalse(self.client.get(endpoint, headers=headers).json()["already_accepted"])
            payload["policy_acceptance"] = {"version": initial["version"], "terms_accepted": True, "privacy_accepted": True}
            self.assertEqual(self.client.post("/book-appointment", headers=headers, json=payload).status_code, 412)
            del payload["policy_acceptance"]
            self.assertEqual(self.client.post("/book-appointment", headers=headers, json=payload).status_code, 422)

    def test_guest_cannot_discover_another_patients_treating_doctor(self):
        with patch.object(scheduling, "resolve_patient_doctor_continuity", return_value={
            "status": "new_patient", "is_returning_patient": False, "message": "Browse the hospital roster.",
        }) as resolve:
            self.client.get("/scheduling/continuity-preference",
                            params={"hospital_id": "clinic-a", "identifier": "existing@example.test"})
        self.assertEqual(resolve.call_args.kwargs["patient_identifier"], "")

    def test_confirmed_booking_is_not_treating_doctor_history_until_consultation(self):
        history = [{"id": "history", "hospitalId": "clinic-a", "doctorId": "doctor-a",
                    "patientEmail": "patient@example.test", "date": "2026-11-01",
                    "time": "10:00", "status": "Confirmed"}]
        with patch("services.continuity_service.load_json", return_value=history):
            self.assertFalse(resolve_patient_doctor_continuity("clinic-a", "patient@example.test")["is_returning_patient"])
            history[0]["status"] = "Completed"
            result = resolve_patient_doctor_continuity("clinic-a", "patient@example.test")
            self.assertTrue(result["is_returning_patient"])
            self.assertEqual(result["preferred_doctor"]["id"], "doctor-a")
            self.assertFalse(resolve_patient_doctor_continuity("clinic-b", "patient@example.test")["is_returning_patient"])
            self.assertEqual(resolve_patient_doctor_continuity("clinic-b", "")["hospital_doctors"], [])

    def test_reception_can_see_assignable_doctors_when_guest_capacity_is_full(self):
        reservation = self.book().json()
        self.book()
        response = self.client.get(f"/appointments/{reservation['id']}/available-doctors", headers=self.headers)
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["available_doctor_ids"], ["doctor-a", "doctor-b"])

    def test_concurrent_reservations_do_not_exceed_doctor_capacity(self):
        with ThreadPoolExecutor(max_workers=4) as pool:
            responses = list(pool.map(lambda _: self.book(), range(4)))
        self.assertEqual(sorted(response.status_code for response in responses), [200, 200, 409, 409])
        self.assertEqual(len({a["id"] for a in self.appointments}), 2)


if __name__ == "__main__":
    unittest.main()
