import assert from "node:assert/strict";
import { PinterestClient } from "../src/client/pinterest-client.js";

async function run() {
  const client = new PinterestClient();
  console.log("1) Auth status:", client.getAuthStatus().mode);

  console.log("2) Testing searchSuggestions...");
  const suggestions = await client.getSearchSuggestions("minimalist desk", 5);
  assert.ok(suggestions.length > 0, "Expected search suggestions");
  console.log("   OK suggestions:", suggestions.slice(0, 3));

  console.log("3) Testing searchPins...");
  const search = await client.searchPins({ query: "brutalist architecture", limit: 10 });
  assert.ok(search.items.length >= 5, `Expected >=5 pins, got ${search.items.length}`);
  console.log("   OK pins:", search.items.length, "hasMore:", search.hasMore, "sample:", search.items[0].imageUrl);

  console.log("4) Testing bulkSearchPins (3 queries with dedup)...");
  const bulk = await client.bulkSearchPins({
    queries: ["japanese ceramic", "mid century lamp", "swiss poster design"],
    perQueryLimit: 8,
    concurrency: 3,
    filter: { excludePromoted: true },
  });
  assert.equal(bulk.succeededQueries, 3, "All 3 bulk queries should succeed");
  assert.ok(bulk.totalUniquePins >= 15, `Expected >=15 unique pins, got ${bulk.totalUniquePins}`);
  console.log("   OK bulk:", {
    totalUniquePins: bulk.totalUniquePins,
    duplicatesRemoved: bulk.duplicatesRemoved,
    durationMs: bulk.durationMs,
  });

  console.log("5) Testing searchBoards & searchUsers...");
  const boards = await client.searchBoards({ query: "interior design", limit: 5 });
  assert.ok(boards.items.length > 0, "Expected boards");
  const users = await client.searchUsers({ query: "design", limit: 5 });
  assert.ok(users.items.length > 0, "Expected users");
  console.log("   OK boards:", boards.items.length, "users:", users.items.length);

  console.log("6) Testing getUserProfile, getUserBoards, getBoardPins...");
  const profile = await client.getUserProfile("pinterest");
  assert.equal(profile.username.toLowerCase(), "pinterest");
  const uBoards = await client.getUserBoards({ username: "pinterest", limit: 3 });
  assert.ok(uBoards.items.length > 0, "Expected user boards");
  const bPins = await client.getBoardPins({ boardRef: uBoards.items[0].id, limit: 5 });
  assert.ok(bPins.items.length > 0, "Expected board pins");
  console.log("   OK profile followers:", profile.followerCount, "first board pins:", bPins.items.length);

  console.log("7) Testing getPin with numeric pin ID...");
  const classicPin = await client.getPin("99360735500167749");
  assert.equal(classicPin.id, "99360735500167749");
  console.log("   OK pin title:", classicPin.title);

  console.log("8) Testing analyzeSearchTrends...");
  const trends = await client.analyzeSearchTrends({
    queries: ["bauhaus poster"],
    perQueryLimit: 12,
  });
  assert.ok(trends.totalPinsAnalyzed >= 5, "Expected analyzed pins");
  console.log("   OK trends top colors:", trends.topColors.slice(0, 3));

  console.log("\nALL LIVE SMOKE TESTS PASSED!");
}

run().catch((err) => {
  console.error("LIVE SMOKE TEST FAILED:", err);
  process.exit(1);
});
