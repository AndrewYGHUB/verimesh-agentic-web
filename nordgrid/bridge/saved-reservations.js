// Persists NordGrid capacity reservations in origin-scoped localStorage so both the page
// and cross-origin bridge confirmation windows share reservation capacity accounting.

export class SavedReservations {
  static KEY = "nordgrid-compute-reservations-v1";

  static all() {
    if (typeof localStorage === "undefined") {
      return [];
    }
    try {
      const parsed = JSON.parse(localStorage.getItem(SavedReservations.KEY) || "[]");
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  static save(receipt, extra = {}) {
    const list = SavedReservations.all().filter((item) => item.receiptId !== receipt.receiptId);
    list.unshift({
      ...receipt,
      ...(extra.startDate ? { _startDate: extra.startDate } : {}),
      ...(extra.priorityTier ? { _priorityTier: extra.priorityTier } : {}),
    });
    if (typeof localStorage !== "undefined") {
      try {
        localStorage.setItem(SavedReservations.KEY, JSON.stringify(list.slice(0, 50)));
      } catch {
        // Storage disabled; keep operation valid for the current window.
      }
    }
    return list;
  }

  static reservedHoursByCluster() {
    const totals = {};
    for (const item of SavedReservations.all()) {
      if (item.status !== "reserved") continue;
      totals[item.clusterId] = (totals[item.clusterId] || 0) + Number(item.gpuHours || 0);
    }
    return totals;
  }
}
