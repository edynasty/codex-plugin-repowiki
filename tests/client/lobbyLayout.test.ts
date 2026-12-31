import { describe, expect, it } from "vitest";
import { chunkLobbyRows, getLobbyGridColumns } from "../../src/client/lobbyLayout";

describe("lobbyLayout", () => {
  it("chooses responsive breakpoints cleanly", () => {
    expect(getLobbyGridColumns(1200, true)).toBe(1);
    expect(getLobbyGridColumns(0, false)).toBe(3);
    expect(getLobbyGridColumns(520, false)).toBe(1);
    expect(getLobbyGridColumns(640, false)).toBe(2);
    expect(getLobbyGridColumns(939, false)).toBe(2);
    expect(getLobbyGridColumns(940, false)).toBe(3);
    expect(getLobbyGridColumns(1088, false)).toBe(3);
  });

  it("preserves order and creates trailing partial rows", () => {
    expect(chunkLobbyRows([1, 2, 3, 4, 5], 3)).toEqual([
      [1, 2, 3],
      [4, 5],
    ]);
    expect(chunkLobbyRows([], 3)).toEqual([]);
    expect(chunkLobbyRows(["a", "b"], 0)).toEqual([["a"], ["b"]]);
  });
});
