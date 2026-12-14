import * as fs from "node:fs";
import * as path from "node:path";

/**
 * The nine collector themes (ui/themes/<id>/*.css, ui/scenes/*.js): THE registry. collectorPageSkin.ts keys its palette/skin table by
 * CollectorId, so adding a theme here without its skin is a compile error. Error pages are in errorPages*.ts.
 */
export const COLLECTOR_THEMES = ["oryzo", "abduction", "aday", "atelier", "geode", "lenticular", "spec", "glyph", "atlas", "glass"] as const;
export type CollectorId = (typeof COLLECTOR_THEMES)[number];
export const isCollector = (name: string): name is CollectorId => (COLLECTOR_THEMES as readonly string[]).includes(name);

let tokens: string | null = null;
/** The family defaults (ui/themes/family.css) plus every theme's tokens (ui/themes/<id>/tokens.css), inlined so a data: page can wear the same palette. */
export function tokensCss(): string {
  if (tokens === null) {
    const dir = path.join(__dirname, "../../ui/themes");
    const parts = [fs.readFileSync(path.join(dir, "family.css"), "utf8")];
    for (const id of COLLECTOR_THEMES) {
      const file = path.join(dir, id, "tokens.css");
      if (fs.existsSync(file)) parts.push(fs.readFileSync(file, "utf8"));
    }
    tokens = parts.join("\n");
  }
  return tokens;
}

export { pagePalette, pageSkin, type PagePalette } from "./collectorPageSkin";
