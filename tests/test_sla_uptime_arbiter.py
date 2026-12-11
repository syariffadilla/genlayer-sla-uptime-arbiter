import importlib.util
import json
import sys
import types
import unittest
from pathlib import Path


def _install_genlayer_mock():
    """Minimal GenVM SDK mock for deterministic offline unit testing."""

    class UserError(Exception):
        pass

    class Address:
        def __init__(self, hex_str: str):
            cleaned = hex_str.strip().lower()
            if not cleaned.startswith("0x"):
                cleaned = "0x" + cleaned
            self._hex = cleaned

        @property
        def as_hex(self) -> str:
            return self._hex

        def __eq__(self, other) -> bool:
            return isinstance(other, Address) and self._hex == other._hex

        def __hash__(self) -> int:
            return hash(self._hex)

    class u256(int):
        def __new__(cls, value=0):
            iv = int(value)
            if iv < 0:
                raise ValueError("u256 cannot be negative")
            return super().__new__(cls, iv)

    class TreeMap(dict):
        @classmethod
        def __class_getitem__(cls, _item):
            return cls

    class Contract:
        def __new__(cls, *args, **kwargs):
            obj = super().__new__(cls)
            for name, ann in getattr(cls, "__annotations__", {}).items():
                if ann is TreeMap:
                    setattr(obj, name, TreeMap())
            return obj

    mock_state = {
        "sender": Address("0x1111111111111111111111111111111111111111"),
        "web_text": "",
        "web_calls": 0,
        "llm_response": "",
        "non_comparative_response": "Arbitration rationale verified.",
        "strict_eq_values": [],
    }

    def _render(url: str, mode: str = "text"):
        mock_state["web_calls"] += 1
        return mock_state["web_text"]

    def _strict_eq(fn):
        val = fn()
        mock_state["strict_eq_values"].append(val)
        return val

    gl_ns = types.SimpleNamespace()
    gl_ns.Contract = Contract
    gl_ns.public = types.SimpleNamespace(write=lambda fn: fn, view=lambda fn: fn)
    gl_ns.vm = types.SimpleNamespace(UserError=UserError)

    class _MessageProxy:
        @property
        def sender_address(self):
            return mock_state["sender"]

    gl_ns.message = _MessageProxy()
    gl_ns.nondet = types.SimpleNamespace(
        web=types.SimpleNamespace(render=_render),
        exec_prompt=lambda prompt, response_format=None: mock_state["llm_response"],
    )
    gl_ns.eq_principle = types.SimpleNamespace(
        strict_eq=_strict_eq,
        prompt_non_comparative=lambda input_fn, task, criteria: (
            input_fn(),
            mock_state["non_comparative_response"],
        )[1],
    )

    mod = types.ModuleType("genlayer")
    mod.gl = gl_ns
    mod.Address = Address
    mod.u256 = u256
    mod.TreeMap = TreeMap
    sys.modules["genlayer"] = mod
    return mod, mock_state


class TestSLAUptimeArbiter(unittest.TestCase):
    CLIENT = "0x1111111111111111111111111111111111111111"
    PROVIDER = "0x2222222222222222222222222222222222222222"
    STRANGER = "0x3333333333333333333333333333333333333333"

    def setUp(self):
        self.gl_mod, self.state = _install_genlayer_mock()
        contract_path = Path(__file__).resolve().parent.parent / "contracts" / "sla_uptime_arbiter.py"
        spec = importlib.util.spec_from_file_location("sla_uptime_arbiter", contract_path)
        self.module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(self.module)
        self.set_sender(self.CLIENT)
        self.contract = self.module.SLAUptimeArbiter()

    def set_sender(self, hex_addr: str):
        self.state["sender"] = self.gl_mod.Address(hex_addr)

    def test_full_breach_lifecycle_single_fetch_and_strict_binding(self):
        self.set_sender(self.CLIENT)
        aid = self.contract.create_agreement(
            provider_address=self.PROVIDER,
            service_name="CloudRPC Mainnet",
            status_base_url="https://status.example-rpc.com",
            sla_terms="99.9% uptime guarantee; unplanned outages over 30 minutes qualify for rebate.",
            max_rebate_bps=2000,
            min_outage_minutes=30,
        )
        self.assertEqual(aid, 1)

        self.set_sender(self.STRANGER)
        with self.assertRaises(self.gl_mod.gl.vm.UserError):
            self.contract.confirm_agreement(aid)

        self.set_sender(self.PROVIDER)
        self.contract.confirm_agreement(aid)

        self.set_sender(self.CLIENT)
        cid = self.contract.file_claim(
            agreement_id=aid,
            incident_url="https://status.example-rpc.com/incidents/2026-outage-01",
            client_summary="RPC endpoints returned 503 for 95 minutes.",
        )

        self.state["web_text"] = "Major Outage: CloudRPC Mainnet unavailable for 95 minutes (unplanned)."
        self.state["llm_response"] = json.dumps({"outcome": "major_breach"})
        self.state["non_comparative_response"] = (
            "Consensus outcome is major_breach (50% of max rebate = 1000 bps)."
        )

        result = self.contract.adjudicate_claim(cid)
        self.assertEqual(self.state["web_calls"], 1)  # Single web fetch only
        self.assertEqual(self.state["strict_eq_values"], ["major_breach"])
        self.assertEqual(result["status"], "APPROVED")
        self.assertEqual(result["outcome"], "major_breach")
        self.assertTrue(result["breached"])
        self.assertEqual(result["severity"], "major")
        self.assertEqual(result["awarded_rebate_bps"], 1000)
        self.assertEqual(self.contract.get_stats()["total_breaches_confirmed"], 1)

    def test_scheduled_maintenance_forces_zero_rebate(self):
        self.set_sender(self.CLIENT)
        aid = self.contract.create_agreement(
            self.PROVIDER,
            "CloudDB",
            "https://status.clouddb.io",
            "Scheduled maintenance is excluded from SLA rebates.",
            1500,
            15,
        )
        self.set_sender(self.PROVIDER)
        self.contract.confirm_agreement(aid)

        self.set_sender(self.CLIENT)
        cid = self.contract.file_claim(
            aid, "https://status.clouddb.io/incidents/maint-1", "DB down 45 minutes."
        )

        self.state["web_text"] = "Scheduled maintenance window completed in 45 minutes."
        self.state["llm_response"] = json.dumps({"outcome": "scheduled_maintenance"})
        result = self.contract.adjudicate_claim(cid)
        self.assertEqual(result["status"], "DENIED")
        self.assertFalse(result["breached"])
        self.assertTrue(result["is_scheduled_maintenance"])
        self.assertEqual(result["awarded_rebate_bps"], 0)

    def test_empty_fetch_keeps_claim_pending_for_retry(self):
        self.set_sender(self.CLIENT)
        aid = self.contract.create_agreement(
            self.PROVIDER, "NodeSvc", "https://status.nodesvc.org", "SLA terms", 1000, 10
        )
        self.set_sender(self.PROVIDER)
        self.contract.confirm_agreement(aid)
        self.set_sender(self.CLIENT)
        cid = self.contract.file_claim(aid, "https://status.nodesvc.org/inc/2", "Outage")

        self.state["web_text"] = ""
        with self.assertRaises(self.gl_mod.gl.vm.UserError):
            self.contract.adjudicate_claim(cid)
        self.assertEqual(self.contract.get_claim(cid)["status"], "PENDING")

    def test_domain_spoofing_and_duplicate_incident_blocked(self):
        self.set_sender(self.CLIENT)
        aid = self.contract.create_agreement(
            self.PROVIDER,
            "RPC Pro",
            "https://status.rpcpro.io",
            "99.95% uptime SLA.",
            1000,
            20,
        )
        self.set_sender(self.PROVIDER)
        self.contract.confirm_agreement(aid)

        self.set_sender(self.CLIENT)
        with self.assertRaises(self.gl_mod.gl.vm.UserError):
            self.contract.file_claim(aid, "https://evil-rpcpro.io/fake-outage", "Fake outage")

        self.contract.file_claim(aid, "https://eu.status.rpcpro.io/inc/9", "EU outage")
        with self.assertRaises(self.gl_mod.gl.vm.UserError):
            self.contract.file_claim(aid, "https://eu.status.rpcpro.io/inc/9", "Duplicate claim")

    def test_malformed_llm_output_fails_closed(self):
        self.set_sender(self.CLIENT)
        aid = self.contract.create_agreement(
            self.PROVIDER, "NodeSvc", "https://status.nodesvc.org", "SLA terms", 1000, 10
        )
        self.set_sender(self.PROVIDER)
        self.contract.confirm_agreement(aid)
        self.set_sender(self.CLIENT)
        cid = self.contract.file_claim(aid, "https://status.nodesvc.org/inc/1", "Outage")

        self.state["web_text"] = "Some status page content"
        self.state["llm_response"] = "NOT VALID JSON"
        result = self.contract.adjudicate_claim(cid)
        self.assertEqual(result["status"], "DENIED")
        self.assertEqual(result["outcome"], "no_breach")
        self.assertEqual(result["awarded_rebate_bps"], 0)


if __name__ == "__main__":
    unittest.main()
