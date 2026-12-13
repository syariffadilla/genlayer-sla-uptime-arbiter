import React, { useEffect, useState, useCallback } from "react";
import {
  DEFAULT_CONTRACT_ADDRESS,
  EXPLORER_BASE,
  connectBrowserWallet,
  executeWriteWithLifecycle,
  fundStudionetAddress,
  getOrCreateSessionAccount,
  readContractView,
} from "./genlayerClient";

const SHORT = (addr) => (addr ? `${addr.slice(0, 6)}...${addr.slice(-4)}` : "—");

export default function App() {
  const [contractAddress, setContractAddress] = useState(DEFAULT_CONTRACT_ADDRESS);
  const [walletMode, setWalletMode] = useState("none"); // none | browser | session
  const [walletAddress, setWalletAddress] = useState("");
  const [sessionRole, setSessionRole] = useState("client");
  const [sessionAccount, setSessionAccount] = useState(null);

  const [stats, setStats] = useState({ total_agreements: 0, total_claims: 0, total_breaches_confirmed: 0 });
  const [agreements, setAgreements] = useState([]);
  const [claims, setClaims] = useState([]);
  const [loading, setLoading] = useState(false);
  const [tab, setTab] = useState("overview");

  const [txState, setTxState] = useState(null); // { stage, message, txHash, error }

  // Form states
  const [providerAddr, setProviderAddr] = useState("");
  const [serviceName, setServiceName] = useState("GitHub API & Actions");
  const [statusBaseUrl, setStatusBaseUrl] = useState("https://www.githubstatus.com");
  const [slaTerms, setSlaTerms] = useState(
    "Unplanned outages lasting over 15 minutes qualify for a service rebate. Scheduled maintenance is excluded."
  );
  const [maxRebateBps, setMaxRebateBps] = useState(2000);
  const [minOutageMinutes, setMinOutageMinutes] = useState(15);

  const [claimAgreementId, setClaimAgreementId] = useState(1);
  const [incidentUrl, setIncidentUrl] = useState("https://www.githubstatus.com/history");
  const [clientSummary, setClientSummary] = useState(
    "Reported unplanned service degradation impacting API requests."
  );

  const activeAddress = walletMode === "browser" ? walletAddress : sessionAccount?.address || "";

  const loadOnChainData = useCallback(async () => {
    if (!contractAddress || !contractAddress.startsWith("0x")) return;
    setLoading(true);
    try {
      const s = await readContractView(contractAddress, "get_stats", []);
      setStats({
        total_agreements: Number(s?.total_agreements || 0),
        total_claims: Number(s?.total_claims || 0),
        total_breaches_confirmed: Number(s?.total_breaches_confirmed || 0),
      });

      const aTotal = Math.min(Number(s?.total_agreements || 0), 20);
      const loadedAgreements = [];
      for (let i = aTotal; i >= 1; i--) {
        try {
          const ag = await readContractView(contractAddress, "get_agreement", [i]);
          loadedAgreements.push(ag);
        } catch {
          // ignore missing
        }
      }
      setAgreements(loadedAgreements);

      const cTotal = Math.min(Number(s?.total_claims || 0), 20);
      const loadedClaims = [];
      for (let i = cTotal; i >= 1; i--) {
        try {
          const cl = await readContractView(contractAddress, "get_claim", [i]);
          loadedClaims.push(cl);
        } catch {
          // ignore missing
        }
      }
      setClaims(loadedClaims);
    } catch (err) {
      setTxState({ stage: "error", message: `Failed reading contract: ${err.message}`, error: true });
    } finally {
      setLoading(false);
    }
  }, [contractAddress]);

  useEffect(() => {
    loadOnChainData();
  }, [loadOnChainData]);

  const handleConnectBrowser = async () => {
    try {
      const addr = await connectBrowserWallet();
      setWalletMode("browser");
      setWalletAddress(addr);
      setTxState({ stage: "finalized", message: `Connected browser wallet ${SHORT(addr)} on GenLayer Studio.` });
    } catch (err) {
      setTxState({ stage: "error", message: err.message, error: true });
    }
  };

  const handleActivateSession = async (role) => {
    try {
      const acc = getOrCreateSessionAccount(role);
      const otherAcc = getOrCreateSessionAccount(role === "client" ? "provider" : "client");
      setSessionRole(role);
      setSessionAccount(acc);
      setWalletMode("session");
      if (role === "client" && !providerAddr) {
        setProviderAddr(otherAcc.address);
      }
      setTxState({
        stage: "waiting",
        message: `Activated Studionet ${role} session wallet (${SHORT(acc.address)}). Requesting test GEN...`,
      });
      try {
        await fundStudionetAddress(acc.address);
        setTxState({
          stage: "finalized",
          message: `Studionet ${role} wallet ready & funded: ${acc.address}`,
        });
      } catch {
        setTxState({
          stage: "finalized",
          message: `Studionet ${role} wallet ready: ${acc.address}`,
        });
      }
    } catch (err) {
      setTxState({ stage: "error", message: err.message, error: true });
    }
  };

  const runWrite = async (functionName, args) => {
    try {
      await executeWriteWithLifecycle({
        contractAddress,
        walletMode,
        walletAddress,
        sessionAccount,
        functionName,
        args,
        onStage: (stage, message, txHash) => {
          setTxState({ stage, message, txHash, error: false });
        },
      });
      await loadOnChainData();
    } catch (err) {
      setTxState({
        stage: "error",
        message: err?.shortMessage || err?.message || String(err),
        error: true,
      });
    }
  };

  const handleCreateAgreement = async (e) => {
    e.preventDefault();
    await runWrite("create_agreement", [
      providerAddr.trim(),
      serviceName.trim(),
      statusBaseUrl.trim(),
      slaTerms.trim(),
      Number(maxRebateBps),
      Number(minOutageMinutes),
    ]);
  };

  const handleFileClaim = async (e) => {
    e.preventDefault();
    await runWrite("file_claim", [
      Number(claimAgreementId),
      incidentUrl.trim(),
      clientSummary.trim(),
    ]);
  };

  const statusPill = (status) => {
    if (status === "ACTIVE" || status === "APPROVED") return <span className="pill">{status}</span>;
    if (status === "PENDING" || status === "DRAFT") return <span className="pill warn">{status}</span>;
    if (status === "DENIED" || status === "CLOSED") return <span className="pill danger">{status}</span>;
    return <span className="pill info">{status}</span>;
  };

  return (
    <div className="container">
      <header className="header">
        <div className="brand">
          <img
            src="./logo.jpg"
            alt="SLA Uptime Arbiter"
            className="brand-badge"
            style={{ objectFit: "cover", padding: 0 }}
          />
          <div>
            <h1>SLA &amp; Uptime Dispute Arbiter</h1>
            <p>
              Trustless on-chain SLA outage arbitration powered by GenLayer live web rendering &amp; strict_eq consensus
            </p>
          </div>
        </div>
        <div className="wallet-bar">
          {activeAddress && (
            <span className="pill info mono">
              {walletMode === "browser" ? "Wallet" : `Session (${sessionRole})`}: {SHORT(activeAddress)}
            </span>
          )}
          <button className="btn btn-primary" onClick={handleConnectBrowser}>
            Connect MetaMask / Rabby
          </button>
          <button className="btn" onClick={() => handleActivateSession("client")}>
            Demo Client Wallet
          </button>
          <button className="btn" onClick={() => handleActivateSession("provider")}>
            Demo Provider Wallet
          </button>
        </div>
      </header>

      <div className="contract-bar">
        <span style={{ color: "var(--muted)", fontWeight: 600 }}>Studio Contract (Chain 61999):</span>
        <input
          value={contractAddress}
          onChange={(e) => setContractAddress(e.target.value.trim())}
          aria-label="Contract Address"
        />
        <button className="btn btn-small" onClick={loadOnChainData} disabled={loading}>
          {loading ? "Syncing..." : "Refresh On-Chain"}
        </button>
        <a
          className="btn btn-small"
          href={`${EXPLORER_BASE}/address/${contractAddress}`}
          target="_blank"
          rel="noreferrer"
        >
          Explorer ↗
        </a>
      </div>

      {txState && (
        <div className={`card tx-banner ${txState.error ? "error" : txState.stage === "finalized" ? "success" : ""}`}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10 }}>
            <strong>{txState.error ? "Transaction Error" : "GenLayer Transaction Lifecycle"}</strong>
            <button className="btn btn-small" onClick={() => setTxState(null)}>
              Dismiss
            </button>
          </div>
          <p style={{ margin: "8px 0 4px", fontSize: 13 }}>{txState.message}</p>
          {txState.txHash && (
            <p className="meta-row mono">
              Tx Hash:{" "}
              <a href={`${EXPLORER_BASE}/tx/${txState.txHash}`} target="_blank" rel="noreferrer">
                {txState.txHash} ↗
              </a>
            </p>
          )}
          {!txState.error && (
            <div className="stepper">
              {["preparing", "signing", "waiting", "finalized"].map((step, i) => {
                const order = { preparing: 0, signing: 1, waiting: 2, finalized: 3 };
                const cur = order[txState.stage] ?? 0;
                const cls = i < cur || txState.stage === "finalized" ? "done" : i === cur ? "active" : "";
                return (
                  <span key={step} className={`step-chip ${cls}`}>
                    {i + 1}. {step.toUpperCase()}
                  </span>
                );
              })}
            </div>
          )}
        </div>
      )}

      <section className="stats-grid">
        <div className="card">
          <div className="stat-label">Total SLA Agreements</div>
          <div className="stat-val">{stats.total_agreements}</div>
        </div>
        <div className="card">
          <div className="stat-label">Outage Claims Filed</div>
          <div className="stat-val">{stats.total_claims}</div>
        </div>
        <div className="card">
          <div className="stat-label">Confirmed SLA Breaches</div>
          <div className="stat-val" style={{ color: "var(--accent)" }}>
            {stats.total_breaches_confirmed}
          </div>
        </div>
        <div className="card">
          <div className="stat-label">Consensus Engine</div>
          <div className="stat-val" style={{ fontSize: 16, marginTop: 12, color: "var(--accent-2)" }}>
            strict_eq + prompt_non_comparative
          </div>
        </div>
      </section>

      <div className="tabs">
        <button className={`tab ${tab === "overview" ? "active" : ""}`} onClick={() => setTab("overview")}>
          Live On-Chain Ledger ({agreements.length} SLAs · {claims.length} Claims)
        </button>
        <button className={`tab ${tab === "create" ? "active" : ""}`} onClick={() => setTab("create")}>
          1. Create SLA Agreement
        </button>
        <button className={`tab ${tab === "claim" ? "active" : ""}`} onClick={() => setTab("claim")}>
          2. File &amp; Adjudicate Claim
        </button>
      </div>

      {tab === "overview" && (
        <div className="grid-2">
          <div className="card">
            <h2 style={{ marginTop: 0, fontSize: 17 }}>On-Chain SLA Agreements</h2>
            {agreements.length === 0 ? (
              <p className="meta-row">No agreements found yet. Create one in Tab 1.</p>
            ) : (
              agreements.map((ag) => (
                <div key={ag.id} className="item-card">
                  <div className="item-head">
                    <strong>
                      #{ag.id} · {ag.service_name}
                    </strong>
                    {statusPill(ag.status)}
                  </div>
                  <div className="meta-row">
                    <strong>Status Domain:</strong>{" "}
                    <a href={ag.status_base_url} target="_blank" rel="noreferrer">
                      {ag.status_base_url}
                    </a>
                  </div>
                  <div className="meta-row">
                    <strong>SLA Terms:</strong> {ag.sla_terms}
                  </div>
                  <div className="meta-row mono">
                    Max Rebate: {ag.max_rebate_bps} bps ({(ag.max_rebate_bps / 100).toFixed(1)}%) · Min Outage:{" "}
                    {ag.min_outage_minutes} min
                  </div>
                  <div className="meta-row mono">
                    Client: {SHORT(ag.client)} · Provider: {SHORT(ag.provider)}
                  </div>
                  <div style={{ display: "flex", gap: 8, marginTop: 10, flexWrap: "wrap" }}>
                    {ag.status === "DRAFT" && (
                      <button
                        className="btn btn-primary btn-small"
                        onClick={() => runWrite("confirm_agreement", [Number(ag.id)])}
                      >
                        Confirm as Provider
                      </button>
                    )}
                    {ag.status === "ACTIVE" && (
                      <button
                        className="btn btn-small"
                        onClick={() => {
                          setClaimAgreementId(ag.id);
                          setIncidentUrl(`${ag.status_base_url.replace(/\/$/, "")}/history`);
                          setTab("claim");
                        }}
                      >
                        File Claim for #{ag.id}
                      </button>
                    )}
                  </div>
                </div>
              ))
            )}
          </div>

          <div className="card">
            <h2 style={{ marginTop: 0, fontSize: 17 }}>Adjudicated &amp; Pending Outage Claims</h2>
            {claims.length === 0 ? (
              <p className="meta-row">No claims filed yet.</p>
            ) : (
              claims.map((cl) => (
                <div key={cl.id} className="item-card">
                  <div className="item-head">
                    <strong>
                      Claim #{cl.id} (SLA #{cl.agreement_id})
                    </strong>
                    {statusPill(cl.status)}
                  </div>
                  <div className="meta-row">
                    <strong>Incident URL:</strong>{" "}
                    <a href={cl.incident_url} target="_blank" rel="noreferrer">
                      {cl.incident_url}
                    </a>
                  </div>
                  <div className="meta-row">
                    <strong>Client Summary:</strong> {cl.client_summary}
                  </div>
                  {cl.status !== "PENDING" ? (
                    <>
                      <div className="meta-row mono" style={{ marginTop: 8 }}>
                        Outcome: <strong>{cl.outcome || "—"}</strong> · Severity: <strong>{cl.severity}</strong> ·
                        Awarded Rebate:{" "}
                        <strong style={{ color: "var(--accent)" }}>
                          {cl.awarded_rebate_bps} bps ({(cl.awarded_rebate_bps / 100).toFixed(1)}%)
                        </strong>
                      </div>
                      {cl.rationale && <div className="rationale-box">{cl.rationale}</div>}
                    </>
                  ) : (
                    <div style={{ marginTop: 10 }}>
                      <button
                        className="btn btn-primary btn-small"
                        onClick={() => runWrite("adjudicate_claim", [Number(cl.id)])}
                      >
                        Run Live Consensus Adjudication
                      </button>
                    </div>
                  )}
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {tab === "create" && (
        <div className="card" style={{ maxWidth: 680 }}>
          <h2 style={{ marginTop: 0, fontSize: 18 }}>Create New On-Chain SLA Agreement</h2>
          <p className="meta-row" style={{ marginBottom: 16 }}>
            Register a bilateral SLA pinned to an official HTTPS status domain. Next, switch to the Provider address
            and call <code>confirm_agreement</code> to activate it.
          </p>
          <form onSubmit={handleCreateAgreement}>
            <div className="field">
              <label>Provider EVM Address (must differ from connected Client)</label>
              <input
                value={providerAddr}
                onChange={(e) => setProviderAddr(e.target.value)}
                placeholder="0x..."
                required
              />
            </div>
            <div className="field">
              <label>Service Name</label>
              <input value={serviceName} onChange={(e) => setServiceName(e.target.value)} required />
            </div>
            <div className="field">
              <label>Official HTTPS Status Page Domain (pinned for incident claims)</label>
              <input value={statusBaseUrl} onChange={(e) => setStatusBaseUrl(e.target.value)} required />
            </div>
            <div className="field">
              <label>Natural-Language SLA Terms</label>
              <textarea value={slaTerms} onChange={(e) => setSlaTerms(e.target.value)} required />
            </div>
            <div className="grid-2">
              <div className="field">
                <label>Max Rebate (basis points, 1–10000)</label>
                <input
                  type="number"
                  min={1}
                  max={10000}
                  value={maxRebateBps}
                  onChange={(e) => setMaxRebateBps(e.target.value)}
                  required
                />
              </div>
              <div className="field">
                <label>Minimum Qualifying Outage (minutes)</label>
                <input
                  type="number"
                  min={1}
                  max={43200}
                  value={minOutageMinutes}
                  onChange={(e) => setMinOutageMinutes(e.target.value)}
                  required
                />
              </div>
            </div>
            <button type="submit" className="btn btn-primary">
              Submit create_agreement Transaction
            </button>
          </form>
        </div>
      )}

      {tab === "claim" && (
        <div className="card" style={{ maxWidth: 680 }}>
          <h2 style={{ marginTop: 0, fontSize: 18 }}>File SLA Outage Claim</h2>
          <p className="meta-row" style={{ marginBottom: 16 }}>
            Must be submitted by the Agreement Client on an <code>ACTIVE</code> agreement, using an HTTPS URL on the
            pinned status domain. After filing, click <strong>Run Live Consensus Adjudication</strong> in the Overview
            tab to trigger GenLayer web fetch + <code>strict_eq</code> consensus.
          </p>
          <form onSubmit={handleFileClaim}>
            <div className="field">
              <label>Agreement ID</label>
              <input
                type="number"
                min={1}
                value={claimAgreementId}
                onChange={(e) => setClaimAgreementId(e.target.value)}
                required
              />
            </div>
            <div className="field">
              <label>Live HTTPS Incident URL (must match agreement status domain)</label>
              <input value={incidentUrl} onChange={(e) => setIncidentUrl(e.target.value)} required />
            </div>
            <div className="field">
              <label>Client Incident Summary</label>
              <textarea value={clientSummary} onChange={(e) => setClientSummary(e.target.value)} required />
            </div>
            <button type="submit" className="btn btn-primary">
              Submit file_claim Transaction
            </button>
          </form>
        </div>
      )}
    </div>
  );
}
