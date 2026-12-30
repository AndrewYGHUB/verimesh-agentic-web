// Deterministic catalog of Nordic zero-carbon compute clusters and priority tiers.

export const PROVIDER_META = Object.freeze({
  providerId: "nordgrid_compute",
  providerName: "NordGrid Compute Exchange",
  defaultOrigin: "https://andrewyghub.github.io",
  greenCertFeeRate: 0.015,
  cancellationFeeRate: 0.05,
  quoteTtlHours: 24,
  contactEmail: "desk@nordgrid.example",
  peers: {
    verimesh_desk: {
      name: "VeriMesh Procurement Desk",
      origin: "https://andrewyghub.github.io",
      url: "https://andrewyghub.github.io/verimesh-agentic-web/",
    },
    helios_ecoaudit: {
      name: "HeliosGrid EcoAudit & Escrow",
      origin: "https://andrewyghub.github.io",
      url: "https://andrewyghub.github.io/verimesh-agentic-web/helios/",
    },
  },
});

export const PRIORITY_TIERS = Object.freeze({
  "spot-flex": {
    id: "spot-flex",
    label: "Spot Flex (preemptible, -15%)",
    multiplier: 0.85,
    cancellationFeeRate: 0,
  },
  "reserved-sla": {
    id: "reserved-sla",
    label: "Reserved SLA (guaranteed window, 1.00x)",
    multiplier: 1.0,
    cancellationFeeRate: 0.05,
  },
  "dedicated-burst": {
    id: "dedicated-burst",
    label: "Dedicated Burst (isolated InfiniBand fabric, 1.22x)",
    multiplier: 1.22,
    cancellationFeeRate: 0.08,
  },
});

export const NORDGRID_CLUSTERS = Object.freeze([
  Object.freeze({
    clusterId: "oslo-hydro-h100",
    name: "Oslo Hydro-H100",
    gpuModel: "H100-SXM",
    region: "NO-Oslo",
    energySource: "Run-of-river Hydroelectric (100% RE100)",
    carbonGPerKwh: 8,
    kwhPerGpuHour: 0.72,
    baseUnitRateCents: 320,
    availableGpuHours: 24000,
    slaUptimePct: 99.95,
    complianceTags: Object.freeze(["EU-GDPR", "ISO-27001", "RE100-Verified"]),
    notes: "Direct Norwegian hydro baseload with liquid cooling and sub-10 gCO2e/kWh audited grid intensity.",
  }),
  Object.freeze({
    clusterId: "lulea-hydro-b200",
    name: "Lulea Hydro-B200",
    gpuModel: "B200-HGX",
    region: "SE-Lulea",
    energySource: "Arctic Hydroelectric + Free-Air Cooling",
    carbonGPerKwh: 11,
    kwhPerGpuHour: 1.05,
    baseUnitRateCents: 480,
    availableGpuHours: 18000,
    slaUptimePct: 99.99,
    complianceTags: Object.freeze(["EU-GDPR", "ISO-27001", "SOC2-Type2", "RE100-Verified", "Zero-Egress"]),
    notes: "Flagship Nordic B200-HGX fabric with Zero-Egress sovereign enclave and SOC2-Type2 attestation.",
  }),
  Object.freeze({
    clusterId: "reykjavik-geo-a100",
    name: "Reykjavik Geo-A100",
    gpuModel: "A100-80GB",
    region: "IS-Reykjavik",
    energySource: "Baseload Geothermal & Hydro (100% RE100)",
    carbonGPerKwh: 16,
    kwhPerGpuHour: 0.45,
    baseUnitRateCents: 195,
    availableGpuHours: 40000,
    slaUptimePct: 99.9,
    complianceTags: Object.freeze(["EU-GDPR", "ISO-27001", "RE100-Verified"]),
    notes: "Cost-efficient geothermal A100-80GB training pool suitable for sustained batch workloads.",
  }),
]);

export const CLUSTER_IDS = Object.freeze(NORDGRID_CLUSTERS.map((c) => c.clusterId));

export function findClusterById(clusterId) {
  return NORDGRID_CLUSTERS.find((c) => c.clusterId === clusterId) || null;
}

export function todayIsoDate() {
  return new Date().toISOString().slice(0, 10);
}

export function defaultStartDate(offsetDays = 3) {
  const dt = new Date(Date.now() + offsetDays * 86400000);
  return dt.toISOString().slice(0, 10);
}

export function formatUsd(cents) {
  return `$${(Number(cents || 0) / 100).toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}
