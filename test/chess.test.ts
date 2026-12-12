import { describe, expect, it } from "vitest";
import { asciiBoard, bestMove, findStockfish, isValidFen, parseMove, piecesToFen, squareCenter } from "../src/mcp/chess";

const START = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";
const startPieces = () => {
  const rows = START.split(" ")[0].split("/");
  const out: Array<{ square: string; piece: string }> = [];
  rows.forEach((row, i) => {
    let file = 0;
    for (const ch of row) {
      if (/\d/u.test(ch)) file += Number(ch);
      else out.push({ square: `${"abcdefgh"[file++]}${8 - i}`, piece: ch });
    }
  });
  return out;
};

describe("chess helpers", () => {
  it("round-trips the starting position to FEN", () => {
    expect(piecesToFen(startPieces(), "w")).toBe(START);
    expect(asciiBoard(startPieces()).split("\n")[0]).toBe("8 r n b q k b n r");
  });
  it("drops castling rights when rooks have moved", () => {
    const pieces = startPieces().filter((p) => p.square !== "h1");
    expect(piecesToFen(pieces, "b").split(" ")[2]).toBe("Qkq");
  });
  it("validates FEN and moves strictly (no injection)", () => {
    expect(isValidFen(START)).toBe(true);
    expect(isValidFen(`${START}\nquit`)).toBe(false);
    expect(parseMove("e7e8q")).toEqual({ from: "e7", to: "e8", promotion: "q" });
    expect(() => parseMove("e2e9")).toThrow();
    expect(() => parseMove("e2e4; rm")).toThrow();
  });
  it("maps squares to pixels for both orientations", () => {
    const rect = { x: 100, y: 50, width: 800, height: 800 };
    expect(squareCenter({ orientation: "white", rect, pieces: [] }, "a8")).toEqual({ x: 150, y: 100 });
    expect(squareCenter({ orientation: "white", rect, pieces: [] }, "h1")).toEqual({ x: 850, y: 800 });
    expect(squareCenter({ orientation: "black", rect, pieces: [] }, "h1")).toEqual({ x: 150, y: 100 });
  });
  it.skipIf(!findStockfish())("finds mate in one with Stockfish", async () => {
    const result = await bestMove("6k1/5ppp/8/8/8/8/8/R3K3 w - - 0 1", 500, 20);
    expect(result.bestMove).toBe("a1a8");
    expect(result.evaluation).toContain("mate");
  }, 15000);
});
