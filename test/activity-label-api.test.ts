// test/activity-label-api.test.ts
// WX-ACT-REQ-003 (spec/028) — GET /characters and GET /characters/:id expose planActivityLabel
// verbatim from character_states.plan_activity_label (including null).

import { describe, it, expect, afterEach } from "vitest";
import express from "express";
import request from "supertest";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { bootstrapOfflineWorld, REPO_ROOT, type OfflineWorld } from "./helpers/world-harness.js";

afterEach(() => {
  delete process.env.WX_AGENT_BRAIN;
});

function serverUrl(rel: string): string {
  return pathToFileURL(path.join(REPO_ROOT, "server", "src", rel)).href;
}

async function mountCharactersRouter(world: OfflineWorld) {
  const appCtx = (await import(serverUrl("services/app-context.ts"))).appContext;
  appCtx.worldManager = world.worldManager;
  appCtx.characterManager = world.characterManager;

  const { default: charactersRouter } = await import(serverUrl("api/routes/characters.ts"));
  const app = express();
  app.use(express.json());
  app.use("/characters", charactersRouter);
  return app;
}

describe("WX-ACT-REQ-003 — GET /characters(/:id) expose planActivityLabel", () => {
  it("AC-003a — field present in both endpoints, matches the store, and reflects null after clearing", async () => {
    const world = await bootstrapOfflineWorld();
    try {
      const app = await mountCharactersRouter(world);
      const id = world.characterManager.getAllProfiles()[0].id as string;

      world.characterManager.updateState(id, { planActivityLabel: "闲逛" });

      const listRes = await request(app).get("/characters");
      expect(listRes.status).toBe(200);
      const found = listRes.body.find((c: { id: string }) => c.id === id);
      expect(found).toBeTruthy();
      expect(found.planActivityLabel).toBe("闲逛");

      const detailRes = await request(app).get(`/characters/${id}`);
      expect(detailRes.status).toBe(200);
      expect(detailRes.body.state.planActivityLabel).toBe("闲逛");

      world.characterManager.updateState(id, { planActivityLabel: null });
      const listRes2 = await request(app).get("/characters");
      const found2 = listRes2.body.find((c: { id: string }) => c.id === id);
      expect(found2.planActivityLabel).toBeNull();
    } finally {
      world.teardown();
    }
  });
});
