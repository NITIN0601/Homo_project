import json
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import unittest


ROOT = Path(__file__).resolve().parents[1]


class ComposeIsolationTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        if not shutil.which("docker"):
            raise unittest.SkipTest("Docker CLI is not installed.")
        result = subprocess.run(
            ["docker", "compose", "version"], capture_output=True, text=True, timeout=15,
        )
        if result.returncode:
            raise unittest.SkipTest("Docker Compose is not available.")

    def config(self, project, frontend_port, postgres_port):
        env = {key: os.environ[key] for key in ("PATH", "HOME", "DOCKER_CONFIG") if key in os.environ}
        env.update({
            "APP_ENV": "development",
            "USE_MOCK_DATA": "true",
            "JWT_SECRET": "synthetic-only-test-secret",
            "POSTGRES_PASSWORD": "synthetic-only",
            "ANON_KEY": "synthetic-only",
            "SERVICE_ROLE_KEY": "synthetic-only",
            "RATE_LIMIT_STORAGE_URI": "memory://",
            "FRONTEND_PORT": str(frontend_port),
        })
        if postgres_port is not None:
            env["POSTGRES_PORT"] = str(postgres_port)
        with tempfile.TemporaryDirectory() as directory:
            empty_env = Path(directory) / "empty.env"
            empty_env.touch()
            result = subprocess.run(
                ["docker", "compose", "--env-file", str(empty_env), "-p", project,
                 "-f", str(ROOT / "infra/docker-compose.yml"), "config", "--format", "json"],
                cwd=ROOT, env=env, capture_output=True, text=True, timeout=30, check=True,
            )
        return json.loads(result.stdout)

    def test_project_scoped_resources_and_distinct_loopback_ports(self):
        first = self.config("synthetic-clinic-a", 15173, 15432)
        second = self.config("synthetic-clinic-b", 25173, 25432)
        for config, frontend_port, postgres_port in (
            (first, "15173", "15432"), (second, "25173", "25432")
        ):
            frontend = config["services"]["frontend"]["ports"][0]
            database = config["services"]["db"]["ports"][0]
            self.assertEqual((frontend["host_ip"], frontend["published"]), ("127.0.0.1", frontend_port))
            self.assertEqual((database["host_ip"], database["published"]), ("127.0.0.1", postgres_port))
        first_volumes = {volume["name"] for volume in first["volumes"].values()}
        second_volumes = {volume["name"] for volume in second["volumes"].values()}
        self.assertTrue(first_volumes)
        self.assertTrue(first_volumes.isdisjoint(second_volumes))
        first_networks = {network["name"] for network in first["networks"].values()}
        second_networks = {network["name"] for network in second["networks"].values()}
        self.assertTrue(first_networks)
        self.assertTrue(first_networks.isdisjoint(second_networks))

    def test_database_port_defaults_to_existing_local_binding(self):
        config = self.config("synthetic-default", 15173, None)
        database = config["services"]["db"]["ports"][0]
        self.assertEqual((database["host_ip"], database["published"]), ("127.0.0.1", "5432"))


if __name__ == "__main__":
    unittest.main()
