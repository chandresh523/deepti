import { spawn } from "node:child_process";
import * as fs from "node:fs";

export interface BoardPiece { square: string; piece: string }
export interface BoardInfo {
  orientation: "white" | "black";
  rect: { x: number; y: number; width: number; height: number };
  pieces: BoardPiece[];
}

const FEN_RE = /^[prnbqkPRNBQK1-8/]+ [wb] (?:-|[KQkq]{1,4}) (?:-|[a-h][36]) \d{1,3} \d{1,4}$/u;
const MOVE_RE = /^([a-h][1-8])([a-h][1-8])([qrbn])?$/u;

export function isValidFen(fen: string): boolean {
  return FEN_RE.test(fen) && fen.split(" ")[0].split("/").length === 8;
}

/** Builds a FEN from piece positions. Castling rights are inferred from king/rook home squares. */
export function piecesToFen(pieces: BoardPiece[], turn: "w" | "b"): string {
  const at = new Map(pieces.map((p) => [p.square, p.piece]));
  const rows: string[] = [];
  for (let rank = 8; rank >= 1; rank--) {
    let row = "";
    let empty = 0;
    for (const file of "abcdefgh") {
      const piece = at.get(`${file}${rank}`);
      if (piece) { row += (empty ? String(empty) : "") + piece; empty = 0; } else empty++;
    }
    rows.push(row + (empty ? String(empty) : ""));
  }
  const has = (sq: string, piece: string) => at.get(sq) === piece;
  let castling = "";
  if (has("e1", "K") && has("h1", "R")) castling += "K";
  if (has("e1", "K") && has("a1", "R")) castling += "Q";
  if (has("e8", "k") && has("h8", "r")) castling += "k";
  if (has("e8", "k") && has("a8", "r")) castling += "q";
  return `${rows.join("/")} ${turn} ${castling || "-"} - 0 1`;
}

export function asciiBoard(pieces: BoardPiece[]): string {
  const at = new Map(pieces.map((p) => [p.square, p.piece]));
  const lines: string[] = [];
  for (let rank = 8; rank >= 1; rank--) {
    lines.push(`${rank} ${[..."abcdefgh"].map((f) => at.get(`${f}${rank}`) ?? ".").join(" ")}`);
  }
  lines.push("  a b c d e f g h");
  return lines.join("\n");
}

export function parseMove(move: string): { from: string; to: string; promotion?: string } {
  const m = MOVE_RE.exec(move);
  if (!m) throw new Error("move must be UCI like e2e4 (promotion: e7e8q)");
  return { from: m[1], to: m[2], promotion: m[3] };
}

/** Centre of a square in page (CSS px) coordinates. */
export function squareCenter(board: BoardInfo, square: string): { x: number; y: number } {
  const file = "abcdefgh".indexOf(square[0]);
  const rank = Number(square[1]) - 1;
  const col = board.orientation === "white" ? file : 7 - file;
  const row = board.orientation === "white" ? 7 - rank : rank;
  const size = board.rect.width / 8;
  return { x: Math.round(board.rect.x + (col + 0.5) * size), y: Math.round(board.rect.y + (row + 0.5) * size) };
}

export function findStockfish(): string | null {
  const candidates = [process.env.STOCKFISH_PATH, "/opt/homebrew/bin/stockfish", "/usr/local/bin/stockfish", "/usr/games/stockfish"];
  return candidates.find((p): p is string => Boolean(p) && fs.existsSync(p as string)) ?? null;
}

export interface EngineResult { bestMove: string; evaluation: string; depth: number; pv: string[] }

/** Asks Stockfish over UCI. `level` 0-20 weakens it; 20 is full strength. */
export function bestMove(fen: string, movetimeMs: number, level: number): Promise<EngineResult> {
  if (!isValidFen(fen)) return Promise.reject(new Error("Invalid FEN"));
  const path = findStockfish();
  if (!path) return Promise.reject(new Error("Stockfish not found. Install it with: brew install stockfish"));
  const time = Math.min(10000, Math.max(100, Math.round(movetimeMs)));
  const skill = Math.min(20, Math.max(0, Math.round(level)));
  return new Promise((resolve, reject) => {
    const engine = spawn(path, [], { stdio: ["pipe", "pipe", "ignore"] });
    let buffer = "";
    let evaluation = "?";
    let depth = 0;
    let pv: string[] = [];
    let stage: "uci" | "ready" | "go" = "uci";
    const timer = setTimeout(() => { engine.kill(); reject(new Error("Stockfish timed out")); }, time + 8000);
    const send = (line: string) => engine.stdin.write(`${line}\n`);
    engine.on("error", (e) => { clearTimeout(timer); reject(e); });
    engine.stdout.on("data", (chunk: Buffer) => {
      buffer += chunk.toString();
      let nl: number;
      while ((nl = buffer.indexOf("\n")) >= 0) {
        const line = buffer.slice(0, nl).trim();
        buffer = buffer.slice(nl + 1);
        if (stage === "uci" && line === "uciok") {
          stage = "ready";
          send(`setoption name Skill Level value ${skill}`);
          send("isready");
        } else if (stage === "ready" && line === "readyok") {
          stage = "go";
          send(`position fen ${fen}`);
          send(`go movetime ${time}`);
        } else if (stage === "go") {
          const info = /^info depth (\d+).* score (cp|mate) (-?\d+).* pv (.+)$/u.exec(line);
          if (info) {
            depth = Number(info[1]);
            evaluation = info[2] === "mate" ? `mate in ${info[3]}` : `${(Number(info[3]) / 100).toFixed(2)} pawns (side to move)`;
            pv = info[4].split(" ").slice(0, 6);
          }
          const best = /^bestmove (\S+)/u.exec(line);
          if (best) {
            clearTimeout(timer);
            engine.kill();
            if (best[1] === "(none)") reject(new Error("No legal moves (game over?)"));
            else resolve({ bestMove: best[1], evaluation, depth, pv });
          }
        }
      }
    });
    send("uci");
  });
}
