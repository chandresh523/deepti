import { describe, expect, it } from "vitest";
import { bestLocalUrl, scoreLocalUrls } from "../src/main/projectRuntime";
describe("choosing the page to open", () => {
  it("prefers the UI over the API when one line names both (Drishti's run.sh)", () => {
    const line = "Drishti: backend http://localhost:8000  ·  worker http://localhost:8001  ·  UI http://localhost:5173";
    expect(bestLocalUrl(line)?.url).toBe("http://localhost:5173/");
    expect(scoreLocalUrls(line).map((u) => u.url)).toEqual(["http://localhost:8000/", "http://localhost:8001/", "http://localhost:5173/"]);
  });
  it("scores a bare API server below a Vite 'Local:' line", () => {
    const api = bestLocalUrl("INFO:     Uvicorn running on http://127.0.0.1:8000 (Press CTRL+C to quit)")!;
    const ui = bestLocalUrl("  ➜  Local:   http://127.0.0.1:5173/")!;
    expect(ui.score).toBeGreaterThan(api.score);
  });
  it("still finds a lone address and the port-phrase fallback", () => {
    expect(bestLocalUrl("Running on http://127.0.0.1:5000")?.url).toBe("http://127.0.0.1:5000/");
    expect(bestLocalUrl("server listening on port 3000")?.url).toBe("http://localhost:3000/");
    expect(bestLocalUrl("nothing here")).toBeNull();
  });
});
