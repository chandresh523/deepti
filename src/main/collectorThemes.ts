import * as fs from "node:fs";
import * as path from "node:path";

/**
 * The nine collector themes (ui/tx/*.css, ui/scenes/*.js): THE registry. collectorPageSkin.ts keys its palette/skin table by
 * CollectorId, so adding a theme here without its skin is a compile error. Error pages are in errorPages*.ts.
 */
export const COLLECTOR_THEMES = ["oryzo", "abduction", "aday", "atelier", "geode", "lenticular", "spec", "glyph", "atlas", "glass"] as const;
export type CollectorId = (typeof COLLECTOR_THEMES)[number];
export const isCollector = (name: string): name is CollectorId => (COLLECTOR_THEMES as readonly string[]).includes(name);

let tokens: string | null = null;
/** ui/tx/tokens.css, inlined so a data: page can wear the same palette. */
export function tokensCss(): string {
  tokens ??= fs.readFileSync(path.join(__dirname, "../../ui/tx/tokens.css"), "utf8");
  return tokens;
}

export { pagePalette, pageSkin, type PagePalette } from "./collectorPageSkin";
