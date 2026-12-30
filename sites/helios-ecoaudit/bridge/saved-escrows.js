// Persists HeliosGrid arbitration escrow receipts in origin-scoped localStorage.

export class SavedEscrows {
  static KEY = "helios-ecoaudit-escrows-v1";

  static all() {
    if (typeof localStorage === "undefined") return [];
    try {
      const parsed = JSON.parse(localStorage.getItem(SavedEscrows.KEY) || "[]");
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  static save(receipt) {
    const list = SavedEscrows.all().filter((item) => item.receiptId !== receipt.receiptId);
    list.unshift(receipt);
    if (typeof localStorage !== "undefined") {
      try {
        localStorage.setItem(SavedEscrows.KEY, JSON.stringify(list.slice(0, 50)));
      } catch {
        // Storage unavailable; keep current session valid.
      }
    }
    return list;
  }
}
