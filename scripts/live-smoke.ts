import assert from "node:assert/strict";
import { PinterestClient } from "../src/pinterest.js";

async function main() {
  const client = new PinterestClient();
  console.log("Status:", client.getStatus().mode);

  const suggestions = await client.getSuggestions("minimalist desk", 5);
  assert.ok(suggestions.length > 0, "Expected suggestions");
  console.log("Suggestions:", suggestions.slice(0, 3));

  const search = await client.searchPins("brutalist architecture", { limit: 8 });
  assert.ok(search.items.length >= 5, "Expected search pins");
  console.log("Search pins:", search.items.length);

  const bulk = await client.bulkSearchPins(["japanese ceramic", "mid century lamp"], { perQueryLimit: 6 });
  assert.equal(bulk.succeededQueries, 2);
  assert.ok(bulk.totalUniquePins >= 8);
  console.log("Bulk search unique pins:", bulk.totalUniquePins);

  const boards = await client.searchBoards("interior design", 3);
  assert.ok(boards.length > 0);
  const users = await client.searchUsers("design", 3);
  assert.ok(users.length > 0);

  const profile = await client.getUserProfile("pinterest");
  assert.equal(profile.username.toLowerCase(), "pinterest");
  const uBoards = await client.getUserBoards("pinterest", 3);
  assert.ok(uBoards.length > 0);
  const bPins = await client.getBoardPins(uBoards[0].id, 3);
  assert.ok(bPins.length > 0);

  console.log("LIVE SMOKE TEST PASSED!");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
