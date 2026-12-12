/**
 * Monaco themes that follow the app's themes. Surfaces come from the live CSS variables, so the editor always sits
 * on the same paper as the rest of the window; syntax colours are per theme, with a dark set for incognito.
 */
const SYNTAX = {
  manga: { light: { keyword: "d8304e", string: "2a2a2a", number: "161616", comment: "7a7a7a", type: "161616", fn: "161616", tag: "d8304e", attr: "3b3b3b" },
           dark: { keyword: "ff6b81", string: "d9cfb4", number: "f1e8d0", comment: "8a8470", type: "f1e8d0", fn: "f1e8d0", tag: "ff6b81", attr: "c9bf9f" } },
  claw: { light: { keyword: "161616", string: "5b5b5b", number: "161616", comment: "8c8c8c", type: "161616", fn: "161616", tag: "161616", attr: "5b5b5b" },
          dark: { keyword: "efefef", string: "b8b8b8", number: "efefef", comment: "737373", type: "efefef", fn: "efefef", tag: "efefef", attr: "b8b8b8" } },
  dada: { light: { keyword: "8458f2", string: "3db600", number: "0082ff", comment: "666666", type: "b8860b", fn: "000000", tag: "fb4947", attr: "0082ff" },
          dark: { keyword: "b79cff", string: "7bd957", number: "5db4ff", comment: "8a8a8a", type: "e0e027", fn: "ffffff", tag: "ff7a78", attr: "5db4ff" } },
  oryzo: { light: { keyword: "b83c00", string: "5a3a22", number: "8a4a00", comment: "8c7a66", type: "3a2410", fn: "3a2410", tag: "b83c00", attr: "6b4a2e" },
          dark: { keyword: "ff8a4a", string: "ffd9a8", number: "ffb36b", comment: "8f7458", type: "ffedd7", fn: "ffedd7", tag: "ff8a4a", attr: "dcc7ab" } },
  abduction: { light: { keyword: "3d5a3d", string: "4a4a4a", number: "2f5f4f", comment: "8a8a8a", type: "1b1a1a", fn: "1b1a1a", tag: "3d5a3d", attr: "555555" },
          dark: { keyword: "dfeddf", string: "c9c9c9", number: "a7c4a7", comment: "7b7b7b", type: "efefef", fn: "efefef", tag: "dfeddf", attr: "b4b4b4" } },
  atelier: { light: { keyword: "141414", string: "626262", number: "3d3d3d", comment: "9a9a9a", type: "141414", fn: "141414", tag: "141414", attr: "626262" },
          dark: { keyword: "f4f4f2", string: "a3a3a3", number: "cfcfcf", comment: "777777", type: "f4f4f2", fn: "f4f4f2", tag: "f4f4f2", attr: "a3a3a3" } },
  geode: { light: { keyword: "6b46e0", string: "b0307a", number: "c4431c", comment: "9b95a3", type: "17161a", fn: "5a2fc4", tag: "6b46e0", attr: "b0307a" },
          dark: { keyword: "ff8a5c", string: "ffb3d1", number: "ffd0a0", comment: "8a7f94", type: "f6eef4", fn: "c5b0ff", tag: "ff8a5c", attr: "ffb3d1" } },
  lenticular: { light: { keyword: "000000", string: "595959", number: "333333", comment: "9a9a9a", type: "000000", fn: "000000", tag: "000000", attr: "595959" },
          dark: { keyword: "d0cec4", string: "a9a79e", number: "d0cec4", comment: "76746d", type: "d0cec4", fn: "d0cec4", tag: "d0cec4", attr: "a9a79e" } },
  spec: { light: { keyword: "2457ff", string: "0a7a4a", number: "d03a00", comment: "8a8f96", type: "000000", fn: "1a3fd0", tag: "ff2d55", attr: "565b62" },
          dark: { keyword: "6b8cff", string: "6fd6a0", number: "ffa070", comment: "6f747b", type: "f4f4f5", fn: "9bb0ff", tag: "ff5c7c", attr: "a6a9ae" } },
  glyph: { light: { keyword: "c93a00", string: "0a7a6e", number: "b0214a", comment: "8a8da8", type: "03040c", fn: "7a2c00", tag: "c93a00", attr: "0a7a6e" },
          dark: { keyword: "ff571a", string: "3fd8c6", number: "f24d73", comment: "6b6f8c", type: "f4f2ec", fn: "ffb08a", tag: "ff571a", attr: "3fd8c6" } },
  glass: { light: { keyword: "0a6cff", string: "0b7a5a", number: "b3410a", comment: "6b7488", type: "0a0d14", fn: "0a0d14", tag: "0a6cff", attr: "4a5368" },
          dark: { keyword: "6fb0ff", string: "7fe3bf", number: "ffb37a", comment: "8a93a8", type: "f4f7ff", fn: "f4f7ff", tag: "6fb0ff", attr: "b8c0d4" } },
  atlas: { light: { keyword: "c42a6a", string: "3a3636", number: "8a2250", comment: "8a8484", type: "181818", fn: "c42a6a", tag: "c42a6a", attr: "5a5656" },
          dark: { keyword: "f65893", string: "eee8e8", number: "ffa3c6", comment: "7d7878", type: "eee8e8", fn: "f65893", tag: "f65893", attr: "c9c4c4" } },
  aday: { light: { keyword: "b3272a", string: "5d5a50", number: "2f6f7a", comment: "98958a", type: "24231f", fn: "24231f", tag: "b3272a", attr: "46443d" },
          dark: { keyword: "ffd9a0", string: "d7d6e6", number: "9fd8e6", comment: "7f82a8", type: "fff8e7", fn: "fff8e7", tag: "ffd9a0", attr: "aeb0cf" },
          dusk: { keyword: "ff9a52", string: "ecd2b4", number: "ffc58a", comment: "a8907a", type: "fff2dc", fn: "fff2dc", tag: "ff9a52", attr: "cdb094" } },
};

const css = (name, fallback) => {
  const v = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return /^#[0-9a-f]{3,8}$/iu.test(v) ? v : fallback;
};

const hex6 = (c) => {
  const v = c.replace("#", "");
  return v.length === 3 ? v.split("").map((x) => x + x).join("") : v.slice(0, 6);
};

const luminance = (c) => {
  const v = hex6(c);
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(v.slice(i, i + 2), 16) / 255);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};

/** The theme id and definition for what is on screen right now. */
export function currentTheme() {
  const html = document.documentElement;
  const name = SYNTAX[html.dataset.theme] ? html.dataset.theme : "manga";
  const incognito = html.dataset.incognito === "true";
  const bg = css("--surface", "#efefef");
  const ink = css("--ink", "#161616");
  const scheme = name === "glass" ? html.dataset.scheme || "" : ""; // Glass surfaces are see-through: the device scheme decides, not the paper colour
  const dark = incognito || (name === "glass" ? scheme === "dark" : luminance(bg) < 0.4);
  const sky = name === "aday" ? html.dataset.sky : "";
  const set = SYNTAX[name][sky === "dusk" && !incognito ? "dusk" : dark ? "dark" : "light"];
  const accent = css("--red", "#d8304e");
  const line = css("--paper-2", dark ? "#1b1b1e" : "#d2d2d2");
  const mute = css("--char-2", "#6a6a6a");
  const t = (token, color, fontStyle) => ({ token, foreground: color, ...(fontStyle ? { fontStyle } : {}) });
  return {
    id: `ab-${name}${incognito ? "-night" : ""}${scheme ? "-" + scheme : ""}${sky ? "-" + sky : ""}`,
    data: {
      base: dark ? "vs-dark" : "vs", inherit: true,
      rules: [
        t("", hex6(ink)), t("comment", set.comment, "italic"), t("keyword", set.keyword, "bold"), t("string", set.string), t("number", set.number),
        t("type", set.type), t("type.identifier", set.type), t("function", set.fn), t("tag", set.tag), t("attribute.name", set.attr),
        t("attribute.value", set.string), t("delimiter", set.comment), t("variable", hex6(ink)), t("constant", set.number),
      ],
      colors: {
        "editor.background": bg, "editor.foreground": ink, "editorLineNumber.foreground": mute, "editorLineNumber.activeForeground": ink,
        "editor.lineHighlightBackground": `#${hex6(line)}${dark ? "88" : "66"}`, "editor.selectionBackground": `#${hex6(accent)}44`,
        "editor.inactiveSelectionBackground": `#${hex6(accent)}22`, "editorCursor.foreground": accent,
        "editorWidget.background": css("--paper", bg), "editorWidget.border": ink, "editorSuggestWidget.background": css("--paper", bg),
        "editorSuggestWidget.selectedBackground": `#${hex6(accent)}33`, "editorHoverWidget.background": css("--paper", bg), "editorHoverWidget.border": ink,
        "editorIndentGuide.background1": `#${hex6(mute)}44`, "editorGutter.background": bg, "scrollbarSlider.background": `#${hex6(mute)}55`,
        "diffEditor.insertedTextBackground": "#2ea04344", "diffEditor.removedTextBackground": `#${hex6(accent)}33`,
        "editorError.foreground": accent, "editorWarning.foreground": dark ? "e0b341" : "a46a00", "editorOverviewRuler.border": "#00000000",
      },
    },
  };
}

/** Defines and applies the matching theme now, and again whenever the app theme or incognito changes. */
export function syncMonacoTheme(monaco) {
  const apply = () => {
    const t = currentTheme();
    monaco.editor.defineTheme(t.id, t.data);
    monaco.editor.setTheme(t.id);
  };
  apply();
  new MutationObserver(apply).observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme", "data-incognito", "data-sky", "data-scheme"] });
}
