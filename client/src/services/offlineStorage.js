// Storage policy and usage apply to the entire origin, including other accounts.
export async function storageProtection(request = false) {
  try {
    const storage = navigator.storage;
    const persistent = request && storage?.persist ? await storage.persist() : await storage?.persisted?.();
    if (persistent != null) return persistent ? 'Persistent' : 'Best effort';
  } catch {
    // A denied storage API must not prevent offline reading.
  }
  return 'Unknown';
}

export async function siteStorageUsage() {
  try {
    const estimate = await navigator.storage?.estimate?.();
    if (Number.isFinite(estimate?.usage)) return `${Math.ceil(estimate.usage / 1048576)} MB`;
  } catch {
    // Estimates are optional, including in private browsing.
  }
  return 'Unknown';
}
