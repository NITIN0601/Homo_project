"""Swagger metadata only: authentication and handler behavior remain unchanged."""

from copy import deepcopy
from datetime import datetime, timedelta, timezone
from typing import Any

from fastapi import FastAPI
from fastapi.openapi.utils import get_openapi
from fastapi.routing import APIRoute, iter_route_contexts

from core import security

_PARAMETER_EXAMPLES = {
    "hospital_id": "demo-hospital",
    "X-Tenant-ID": "demo-hospital",
    "X-Hospital-ID": "demo-hospital",
    "X-Request-ID": "demo-swagger-request",
    "patient_id": "replace-with-patient-profile-id",
    "doctor_id": "replace-with-roster-doctor-id",
    "appointment_id": "replace-with-appointment-id",
    "invoice_id": "replace-with-invoice-id",
    "interaction_id": "replace-with-recording-id",
    "tracking_id": "replace-with-tracking-id",
    "identifier": "patient.apollo@example.test",
    "slot": "10:00",
}
_MODEL_EXAMPLES = {
    "RegisterRequest": {
        "name": "Synthetic Demo Patient", "email": "new.patient@example.test",
        "password": "Patient@1234", "role": "patient", "hospital_id": "demo-hospital",
    },
    "InviteUserRequest": {
        "name": "Synthetic Invited Patient", "email": "invited.patient@example.test",
        "role": "patient", "hospital_id": "demo-hospital", "send_email": False, "send_sms": False,
    },
    "VerifyInviteRequest": {"token": "replace-with-returned-invite-token", "password": "Patient@1234"},
    "HospitalFeaturesUpdateRequest": {
        "features": {"enableTelemedicine": True},
        "adminCustomization": {"enabled": True, "sections": ["branding"], "features": ["enableTelemedicine"]},
    },
    "AdminCustomizationPolicyRequest": {
        "enabled": True, "sections": ["branding"], "features": ["enableTelemedicine"],
    },
    "UpdateConsultationInvoiceRequest": {"status": "pending", "description": "Synthetic testing invoice"},
    "UpdateInventoryItemRequest": {"stock": 10},
    "CreateOrderRequest": {
        "customerName": "Synthetic Demo Patient", "customerEmail": "patient.apollo@example.test",
        "items": [{"name": "Synthetic catalogue item", "quantity": 1, "priceINR": 100}],
        "totalAmountINR": 100, "paymentMethod": "cod",
    },
}
_OBJECT_EXAMPLES = {
    ("PUT", "/api/v1/super-admin/hospitals/{hospital_id}"): {
        "name": "Synthetic Demo Partner", "branding": {"primaryColor": "#1e3a8a"},
    },
    ("PUT", "/api/v1/hospitals/{hospital_id}/customization"): {
        "branding": {"primaryColor": "#1e3a8a"},
    },
    ("PATCH", "/api/v1/hospitals/{hospital_id}/features"): {"enableTelemedicine": True},
    ("PUT", "/api/v1/doctors/{doctor_id}"): {"name": "Synthetic Demo Physician"},
    ("PUT", "/api/v1/super-admin/hospitals/{hospital_id}/doctors/{doctor_id}"): {
        "name": "Synthetic Demo Physician",
    },
    ("POST", "/api/v1/visit-summaries"): {
        "patientId": "replace-with-assigned-patient-id",
        "visit": {"id": "synthetic-visit", "clinicalNotes": "Synthetic demonstration only"},
    },
}
_DISABLED_MEDIA = {
    "/api/v1/ai/upload-and-parse-audio",
    "/api/v1/patients/{patient_id}/upload-prescription",
    "/api/v1/prescriptions/upload",
    "/api/v1/recordings/{interaction_id}",
    "/api/v1/recordings/{interaction_id}/verify-watermark",
}
_PRODUCTION_GATED = {
    "/api/v1/auth/register", "/api/v1/auth/send-otp", "/api/v1/auth/verify-otp",
    "/api/v1/auth/accept-invite", "/api/v1/auth/accept-invite-google",
    "/api/v1/ai/parse-homeopathy", "/api/v1/ai/jev-classify", "/api/v1/ai/jev-repertorize",
    "/api/v1/patient-records", "/api/v1/sync/reconcile",
}


def _example(schema: dict[str, Any], schemas: dict[str, Any], field: str = "") -> Any:
    if "$ref" in schema:
        name = schema["$ref"].rsplit("/", 1)[-1]
        if name in _MODEL_EXAMPLES:
            return deepcopy(_MODEL_EXAMPLES[name])
        return _example(schemas[name], schemas, field)
    if "anyOf" in schema:
        branch = next(part for part in schema["anyOf"] if part.get("type") != "null")
        return _example(branch, schemas, field)
    if "enum" in schema:
        return schema["enum"][0]
    if field in ("hospital_id", "hospitalId"):
        return "demo-hospital"
    if field in ("doctor_id", "doctorId"):
        return "replace-with-roster-doctor-id"
    if field in ("patientId", "patient_id"):
        return "replace-with-patient-profile-id"
    if field in ("start_time", "end_time", "date", "hospital_date", "visiting_date"):
        future = datetime.now(timezone.utc) + timedelta(days=2)
        if field in ("start_time", "end_time"):
            future = future.replace(hour=10, minute=30 if field == "end_time" else 0, second=0, microsecond=0)
            return future.isoformat()
        return future.date().isoformat()
    if field == "timestamp":
        return datetime.now(timezone.utc).isoformat()
    if "email" in field.lower():
        return "patient@example.test"
    if field in ("text", "state", "description", "clinicalNotes"):
        return "Synthetic demonstration only; not for clinical use."
    if field == "file_hash":
        return "0" * 64
    if "default" in schema and schema["default"] is not None:
        return deepcopy(schema["default"])
    if "example" in schema:
        return deepcopy(schema["example"])
    kind = schema.get("type")
    if kind == "object":
        properties = schema.get("properties", {})
        fields = schema.get("required") or list(properties)[:1]
        result = {name: _example(properties[name], schemas, name) for name in fields}
        if "hospital_id" in properties:
            result["hospital_id"] = "demo-hospital"
        if "doctor_id" in properties:
            result["doctor_id"] = "replace-with-roster-doctor-id"
        return result
    if kind == "array":
        return [_example(schema.get("items", {}), schemas)] if schema.get("minItems", 0) else []
    if kind == "boolean":
        return False
    if kind in ("number", "integer"):
        return max(1, schema.get("minimum", 0), schema.get("exclusiveMinimum", 0) + 1)
    if kind == "string":
        return "synthetic-example".ljust(schema.get("minLength", 0), "x")
    if not schema or set(schema).issubset({"title", "description"}):
        return "synthetic-example"
    raise ValueError(f"Cannot document request example for schema: {schema}")


def configure_openapi(app: FastAPI) -> None:
    def build_schema() -> dict[str, Any]:
        if app.openapi_schema is not None:
            return app.openapi_schema
        schema = get_openapi(
            title=app.title, version=app.version, description=app.description,
            routes=app.routes, tags=app.openapi_tags, servers=app.servers,
        )
        components = schema.setdefault("components", {})
        components.setdefault("securitySchemes", {})["BearerAuth"] = {
            "type": "http", "scheme": "bearer", "bearerFormat": "JWT",
            "description": "POST /api/v1/auth/login, copy token, then paste the raw JWT here. Swagger adds Bearer automatically.",
        }
        schemas = components.get("schemas", {})
        for route_context in iter_route_contexts(app.routes):
            route = route_context.original_route
            if not isinstance(route, APIRoute) or not route.include_in_schema:
                continue
            for method in route.methods:
                operation = schema["paths"][route_context.path_format][method.lower()]
                parameters = operation.setdefault("parameters", [])
                has_auth_header = any(p["in"] == "header" and p["name"].lower() == "authorization" for p in parameters)
                policy = None
                if has_auth_header:
                    policy = "optional" if route_context.path_format.endswith("/auth/logout") else "required"
                    if any(
                        dependency.call is security.get_current_user_optional
                        for dependency in route.dependant.dependencies
                    ):
                        policy = "optional"
                if policy:
                    operation["security"] = [{"BearerAuth": []}] + ([{}] if policy == "optional" else [])
                    parameters[:] = [p for p in parameters if not (p["in"] == "header" and p["name"].lower() == "authorization")]
                    for code, message in (("401", "Missing, invalid, or expired bearer token."), ("403", "Role or partner access is not permitted.")):
                        operation["responses"].setdefault(code, {
                            "description": message,
                            "content": {"application/json": {"example": {"detail": message}}},
                        })
                for name, description in (
                    ("X-Tenant-ID", "Enrolled partner ID; does not grant access to another partner."),
                    ("X-Hospital-ID", "Hospital hint; authenticated assignment remains authoritative where enforced."),
                    ("X-Request-ID", "Diagnostic correlation ID. Use a new value per request."),
                ):
                    if not any(p["in"] == "header" and p["name"].lower() == name.lower() for p in parameters):
                        parameters.append({"name": name, "in": "header", "required": False, "schema": {"type": "string"}, "description": description})
                for parameter in parameters:
                    name = parameter["name"]
                    if name in _PARAMETER_EXAMPLES:
                        parameter.setdefault("example", _PARAMETER_EXAMPLES[name])
                    elif parameter["in"] == "query" and parameter.get("schema", {}).get("type") in ("string", "integer", "number", "boolean"):
                        parameter.setdefault("example", _example(parameter["schema"], schemas, name))
                    if parameter["in"] == "path":
                        parameter["description"] = (parameter.get("description", "") + " Use an exact ID returned by the relevant lookup; illustrative IDs may need replacement.").strip()
                content = operation.get("requestBody", {}).get("content", {}).get("application/json")
                if content is not None:
                    body_schema = content["schema"]
                    if body_schema.get("$ref", "").endswith("/LoginRequest"):
                        roles = {"admin": ("admin.apollo@example.test", "Admin@1234"), "controller": ("superadmin@example.com", "Admin@12345")}
                        if not route.path_format.endswith("/admin-login"):
                            roles["patient"] = ("patient.apollo@example.test", "Patient@1234")
                        content.setdefault("examples", {}).update({
                            role: {"summary": f"Synthetic {role} login (not a production default)", "value": {"email": email, "password": password}}
                            for role, (email, password) in roles.items()
                        })
                    else:
                        value = _OBJECT_EXAMPLES.get((method, route.path_format))
                        if value is None:
                            value = _example(body_schema, schemas)
                        content.setdefault("examples", {}).setdefault("synthetic", {
                            "summary": "Illustrative synthetic request; replace lookup IDs before executing",
                            "value": value,
                        })
                    operation["requestBody"]["description"] = (
                        operation["requestBody"].get("description", "") +
                        " Examples are synthetic documentation, not provisioned accounts or production defaults. Writes can change data; verify role, partner, IDs, and availability before Execute."
                    ).strip()
                    if body_schema.get("type") == "object" and not body_schema.get("properties") and (method, route.path_format) not in _OBJECT_EXAMPLES:
                        operation["requestBody"]["description"] += " This handler accepts an untyped object; domain-specific fields are not fully described by a validated request model."
                if route_context.path_format in _DISABLED_MEDIA or route_context.path_format in _PRODUCTION_GATED:
                    note = "Currently unavailable (503) after access checks." if route_context.path_format in _DISABLED_MEDIA else "Production use is restricted (503); synthetic demo availability does not certify production support."
                    operation["description"] = (operation.get("description", "") + "\n\n**Availability:** " + note).strip()
                    operation["responses"].setdefault("503", {"description": note})
        app.openapi_schema = schema
        return schema

    app.openapi = build_schema
