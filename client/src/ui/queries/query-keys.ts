// Centralised React Query keys. Per-character keys always include the id so a
// character switch can never serve another character's cached data.

export const queryKeys = {
  world: ["world"] as const,
  worldTime: ["worldTime"] as const,
  characters: ["characters"] as const,
  character: (id: string) => ["character", id] as const,
  needs: (id: string) => ["needs", id] as const,
  inventory: (id: string) => ["inventory", id] as const,
  quests: (id: string) => ["quests", id] as const,
  // Per-(vendor, buyer): a control switch must never serve another buyer's
  // reputation-adjusted prices/gold for the same vendor.
  vendor: (vendorId: string, buyerId: string) => ["vendor", vendorId, buyerId] as const,
  reputation: (holderId: string, towardId: string) => ["reputation", holderId, towardId] as const,
};
