import type { BrowserView } from "electron";

export interface ChessBoard {
  site: "lichess" | "chess.com";
  orientation: "white" | "black";
  rect: { x: number; y: number; width: number; height: number };
  pieces: Array<{ square: string; piece: string }>;
}

/** Fixed, read-only script (never built from agent input). Reads piece positions from the DOM. */
const READ_BOARD = `(() => {
  const FILES = "abcdefgh";
  const letter = { pawn: "p", knight: "n", bishop: "b", rook: "r", queen: "q", king: "k" };
  const rectOf = (el) => { const r = el.getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height }; };
  const board = document.querySelector("cg-board");
  if (board) {
    const wrap = board.closest(".cg-wrap");
    const black = !!wrap && wrap.classList.contains("orientation-black");
    const rect = rectOf(board), sq = rect.width / 8, pieces = [];
    for (const p of board.querySelectorAll("piece")) {
      if (p.classList.contains("ghost") || p.classList.contains("fading")) continue;
      const kind = Object.keys(letter).find((k) => p.classList.contains(k));
      const colour = p.classList.contains("white") ? "w" : p.classList.contains("black") ? "b" : null;
      const m = /translate\\(([-\\d.]+)px,\\s*([-\\d.]+)px/.exec(p.style.transform || "");
      if (!kind || !colour || !m) continue;
      const col = Math.round(parseFloat(m[1]) / sq), row = Math.round(parseFloat(m[2]) / sq);
      const file = black ? 7 - col : col, rank = black ? row : 7 - row;
      if (file < 0 || file > 7 || rank < 0 || rank > 7) continue;
      const ch = letter[kind];
      pieces.push({ square: FILES[file] + (rank + 1), piece: colour === "w" ? ch.toUpperCase() : ch });
    }
    return { site: "lichess", orientation: black ? "black" : "white", rect, pieces };
  }
  const cc = document.querySelector("wc-chess-board, chess-board");
  if (cc) {
    const pieces = [];
    for (const p of cc.querySelectorAll(".piece")) {
      const t = /\\b([wb])([pnbrqk])\\b/.exec(p.className), s = /square-(\\d)(\\d)/.exec(p.className);
      if (!t || !s) continue;
      pieces.push({ square: FILES[Number(s[1]) - 1] + s[2], piece: t[1] === "w" ? t[2].toUpperCase() : t[2] });
    }
    return { site: "chess.com", orientation: cc.classList.contains("flipped") ? "black" : "white", rect: rectOf(cc), pieces };
  }
  return null;
})()`;

export async function readChessBoard(view: BrowserView): Promise<ChessBoard> {
  const out = await view.webContents.debugger.sendCommand("Runtime.evaluate", {
    expression: READ_BOARD,
    returnByValue: true,
  }) as { result: { value?: ChessBoard | null } };
  const board = out.result.value;
  if (!board || board.pieces.length === 0) {
    throw new Error("No chess board found on this page (supported: lichess.org, chess.com). Take a screenshot and read the board visually instead.");
  }
  return board;
}
