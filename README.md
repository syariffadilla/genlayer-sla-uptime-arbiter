# SLA & Uptime Dispute Arbiter (`SLAUptimeArbiter`)

A GenLayer **Intelligent Contract** that automates Service Level Agreement (SLA) outage arbitration and parametric rebate adjudication directly from live public status pages—without centralized oracles or manual ticket disputes.

## Why This Requires GenLayer

Real-world infrastructure providers (RPC nodes, cloud APIs, SaaS vendors) publish outage post-mortems in unstructured natural language on public status pages. Traditional EVM smart contracts cannot read live HTTPS pages or interpret natural-language SLA exclusions (such as *scheduled maintenance windows* vs. *unplanned outages*).

`SLAUptimeArbiter` leverages GenLayer's unique capabilities:
1. **Live Web Ingestion (`gl.nondet.web.render`)**: Validators independently fetch the live incident URL directly from the provider's agreed HTTPS status domain.
2. **AI Incident Adjudication (`gl.nondet.exec_prompt`)**: Extracts whether an unplanned outage occurred, checks it against the custom natural-language `sla_terms` and `min_outage_minutes`, and maps severity to a quantized rebate tier (`0%`, `25%`, `50%`, `100%` of `max_rebate_bps`).
3. **Dual Equivalence Principles**:
   - **`gl.eq_principle.strict_eq`** for a single canonical `outcome` enum (`no_breach`, `scheduled_maintenance`, `minor_breach`, `major_breach`, `critical_breach`). Every stored verdict and payout field (`status`, `breached`, `is_scheduled_maintenance`, `severity`, `awarded_rebate_bps`) is derived deterministically solely from that consensus-verified `outcome` via `OUTCOME_SPEC`—eliminating any unvalidated leader fields or leader-equivocation surface.
   - **`gl.eq_principle.prompt_non_comparative`** for the human-readable 2-sentence arbitration notice (derived from the consensus outcome with no redundant web fetch), validated against strict factual criteria.

## Architecture & State Machine

```mermaid
flowchart LR
    A["create_agreement (Client)"] --> B["DRAFT"]
    B -->|"confirm_agreement (Provider)"| C["ACTIVE"]
    C -->|"file_claim (Client + Verified Host)"| D["Claim PENDING"]
    D -->|"adjudicate_claim (Web + LLM + Eq Principle)"| E["APPROVED / DENIED"]
    C -->|"close_agreement (Client/Provider)"| F["CLOSED"]
```

### Security & Anti-Abuse Design
- **Domain Pinning**: `file_claim` enforces that `incident_url` uses `https://`, rejects private/local hosts, and strictly matches the `status_base_url` host (or its subdomain) registered in the agreement.
- **Duplicate Claim Prevention**: SHA-256 hash deduplication (`agreement_id:incident_url`) prevents double-claiming the same incident.
- **Prompt-Injection Isolation**: Both the live web excerpt and client summary are JSON-escaped (`json.dumps`) and explicitly framed as `UNTRUSTED DATA`.
- **Fail-Closed & Retry-Safe Fetch Handling**: Malformed LLM outputs deterministically map to `no_breach` (`DENIED`, `0` bps), while empty/unreachable status page fetches revert (`UserError`) so transient network glitches keep the claim `PENDING` instead of permanently denying it.
- **GenVM Storage Compliance**: Uses only GenVM storage primitives (`TreeMap`, `Address`, `u256`) and never accesses `self.*` inside non-deterministic closures.

## Deploy & Test in GenLayer Studio

1. Open [GenLayer Studio](https://studio.genlayer.com).
2. Create a new contract file `sla_uptime_arbiter.py` and paste [contracts/sla_uptime_arbiter.py](contracts/sla_uptime_arbiter.py).
3. Click **Deploy** (constructor takes no arguments).
4. Run a full end-to-end demo:
   - **Step 1 (`create_agreement` from Account 1 / Client)**:
     - `provider_address`: `"<Account 2 address>"`
     - `service_name`: `"GitHub API & Actions"`
     - `status_base_url`: `"https://www.githubstatus.com"`
     - `sla_terms`: `"Unplanned incidents causing degraded performance or outage lasting over 15 minutes qualify for a service rebate. Scheduled maintenance is excluded."`
     - `max_rebate_bps`: `2000` (20%)
     - `min_outage_minutes`: `15`
   - **Step 2 (`confirm_agreement` from Account 2 / Provider)**:
     - `agreement_id`: `1`
   - **Step 3 (`file_claim` from Account 1 / Client)**:
     - `agreement_id`: `1`
     - `incident_url`: `"https://www.githubstatus.com/history"` (or any specific incident URL on `www.githubstatus.com`)
     - `client_summary`: `"Reported service outage impacting API requests."`
   - **Step 4 (`adjudicate_claim` from any account)**:
     - `claim_id`: `1`
   - **Step 5 (`get_claim` / `get_stats`)**:
     - Inspect the on-chain verdict, `awarded_rebate_bps`, and validated `rationale`.

## Live Web App & GenLayer Studio Deployment

- **Live Web App (GitHub Pages):** https://syariffadilla.github.io/genlayer-sla-uptime-arbiter/
- **Live-Tested Contract (Studio):** [`0xeC0669C63bc859EDAdBE11DF2a09e60573b0FeCa`](https://explorer-studio.genlayer.com/address/0xeC0669C63bc859EDAdBE11DF2a09e60573b0FeCa)
- **Full-Consensus Deployment (Studio):** [`0x7753eF19C2d1F13028a3a1d7b9e8a18767023d5f`](https://explorer-studio.genlayer.com/address/0x7753eF19C2d1F13028a3a1d7b9e8a18767023d5f)
- **End-to-End Finalized Transactions:**
  - `create_agreement`: [`0x0e06c678...31b36f59b`](https://explorer-studio.genlayer.com/tx/0x0e06c67823e48b6f99047b994ad7379542a96e2c19549a92637d2de31b36f59b)
  - `confirm_agreement(1)`: [`0x3d8068b0...98b23908b`](https://explorer-studio.genlayer.com/tx/0x3d8068b0dc8ace035791bfa5d27960c95e1018a5f1d6c4a19bf509898b23908b)
  - `file_claim(1)`: [`0x31eed233...c91ee80dd`](https://explorer-studio.genlayer.com/tx/0x31eed23335962d9f5fcb402f394dc2cb529fed5fa121dd000e2fb25c91ee80dd)
  - `adjudicate_claim(1)` (`APPROVED`, `minor_breach`, `500 bps`): [`0xfc680584...29a14fbea`](https://explorer-studio.genlayer.com/tx/0xfc680584573ca9007390dbf089d46ac878b72c65765177453f1150729a14fbea)

## Run the Frontend Locally

```bash
cd frontend
npm install
npm run dev
```

The React + `genlayer-js` frontend connects directly to GenLayer Studio (`chainId: 61999`), supports both MetaMask/Rabby and instant auto-funded Studionet demo wallets (Client & Provider roles), and tracks the full transaction lifecycle (`preparing -> signing -> waiting -> finalized`).

## Run Offline Unit Tests

```bash
python -m unittest discover -s tests -v
```

## Project Structure

```text
ic-sla-uptime-arbiter/
├── contracts/
│   └── sla_uptime_arbiter.py      # Main GenLayer Intelligent Contract
├── tests/
│   └── test_sla_uptime_arbiter.py # Offline unit tests with GenVM mock harness
└── README.md
```
