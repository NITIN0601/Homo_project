import unittest

from core.openapi import configure_openapi
from core.security import create_access_token, get_current_user_optional, require_admin_role
from fastapi import Depends, FastAPI, File, Header, HTTPException, Query, UploadFile
from fastapi.routing import APIRoute, iter_route_contexts
from fastapi.testclient import TestClient
from pydantic import TypeAdapter
from schemas.auth import LoginRequest


class TestSwaggerContracts(unittest.TestCase):
    def setUp(self):
        self.app = FastAPI()

        @self.app.post("/auth/login")
        def login(payload: LoginRequest):
            return {"email": payload.email}

        @self.app.get("/admin/{hospital_id}")
        def admin(
            hospital_id: str,
            limit: int = Query(10, ge=1, le=100),
            user: dict = Depends(require_admin_role),
        ):
            return {"hospital_id": hospital_id, "limit": limit}

        @self.app.get("/optional")
        def optional(user: dict | None = Depends(get_current_user_optional)):
            return {"authenticated": user is not None}

        @self.app.get("/manual")
        def manual(authorization: str | None = Header(None)):
            if not authorization:
                raise HTTPException(status_code=401, detail="Authentication required")
            return {"authenticated": True}

        @self.app.post("/upload")
        def upload(file: UploadFile = File(...), user: dict = Depends(require_admin_role)):
            return {"filename": file.filename}

        configure_openapi(self.app)
        self.client = TestClient(self.app)

    def test_native_bearer_authorization_preserves_optional_and_required_access(self):
        schema = self.app.openapi()
        self.assertEqual(schema["components"]["securitySchemes"]["BearerAuth"]["scheme"], "bearer")
        self.assertEqual(schema["paths"]["/admin/{hospital_id}"]["get"]["security"], [{"BearerAuth": []}])
        self.assertEqual(schema["paths"]["/optional"]["get"]["security"], [{"BearerAuth": []}, {}])
        self.assertEqual(schema["paths"]["/manual"]["get"]["security"], [{"BearerAuth": []}])
        self.assertNotIn("security", schema["paths"]["/auth/login"]["post"])
        self.assertEqual(self.client.get("/admin/demo-hospital").status_code, 401)
        self.assertEqual(self.client.get("/manual").status_code, 401)
        self.assertEqual(self.client.get("/optional").json(), {"authenticated": False})
        patient = create_access_token({"id": "synthetic-patient", "role": "patient"})
        admin = create_access_token({"id": "synthetic-admin", "role": "admin"})
        self.assertEqual(self.client.get("/admin/demo-hospital", headers={"Authorization": f"Bearer {patient}"}).status_code, 403)
        self.assertEqual(self.client.get("/admin/demo-hospital", headers={"Authorization": f"Bearer {admin}"}).status_code, 200)

    def test_swagger_parameters_and_role_login_examples_are_usable(self):
        schema = self.app.openapi()
        parameters = schema["paths"]["/admin/{hospital_id}"]["get"]["parameters"]
        self.assertFalse(any(p["name"].lower() == "authorization" for p in parameters))
        self.assertEqual(len([p for p in parameters if p["name"] == "X-Tenant-ID"]), 1)
        hospital = next(p for p in parameters if p["name"] == "hospital_id")
        self.assertTrue(hospital["required"])
        self.assertEqual(hospital["example"], "demo-hospital")
        self.assertIn("exact ID", hospital["description"])
        examples = schema["paths"]["/auth/login"]["post"]["requestBody"]["content"]["application/json"]["examples"]
        for example in examples.values():
            LoginRequest.model_validate(example["value"])
        self.assertIn("patient", examples)
        self.assertIn("controller", examples)

    def test_multipart_file_input_is_preserved(self):
        content = self.app.openapi()["paths"]["/upload"]["post"]["requestBody"]["content"]
        self.assertIn("multipart/form-data", content)
        self.assertNotIn("application/json", content)

    def test_all_application_json_examples_validate_against_handler_models(self):
        from main import app

        schema = app.openapi()
        route_contexts = [
            context
            for context in iter_route_contexts(app.routes)
            if isinstance(context.original_route, APIRoute) and context.original_route.include_in_schema
        ]
        documented_operations = {
            (context.path_format, method.lower())
            for context in route_contexts
            for method in context.original_route.methods
        }
        openapi_operations = {
            (path, method)
            for path, operations in schema["paths"].items()
            for method in operations
        }
        self.assertEqual(documented_operations, openapi_operations)

        for context in route_contexts:
            route = context.original_route
            for method in route.methods:
                operation = schema["paths"][context.path_format][method.lower()]
                content = operation.get("requestBody", {}).get("content", {}).get("application/json")
                if content is None:
                    continue
                with self.subTest(method=method, path=route.path_format):
                    self.assertTrue(content.get("examples"))
                    self.assertEqual(len(route.dependant.body_params), 1)
                    adapter = TypeAdapter(route.dependant.body_params[0].field_info.annotation)
                    for example in content["examples"].values():
                        adapter.validate_python(example["value"])
