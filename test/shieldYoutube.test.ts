import { describe, expect, it } from "vitest";
import { isYouTube } from "../src/main/shield";

describe("isYouTube", () => {
  it("matches YouTube and its embed hosts only", () => {
    expect(isYouTube("https://www.youtube.com/watch?v=abc")).toBe(true);
    expect(isYouTube("https://youtube.com/")).toBe(true);
    expect(isYouTube("https://www.youtube-nocookie.com/embed/abc")).toBe(true);
    expect(isYouTube("https://notyoutube.com/")).toBe(false);
    expect(isYouTube("https://youtube.com.evil.example/")).toBe(false);
    expect(isYouTube("not a url")).toBe(false);
  });
});
