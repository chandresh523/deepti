/**
 * Fixed code wrapped around an approved agent script. Gives bots three helpers
 * (abLog, abEvery, abFrame) whose timers can all be cancelled by browser_stop_script.
 */
export function wrapScript(script: string): string {
  return `(async () => {
  const B = window.__abBot || (window.__abBot = { log: [], timers: [], rafs: [], stops: [] });
  const abLog = (...a) => {
    B.log.push(a.map((x) => { try { return typeof x === "string" ? x : JSON.stringify(x); } catch (e) { return String(x); } }).join(" ").slice(0, 400));
    if (B.log.length > 200) B.log.shift();
  };
  const abEvery = (fn, ms) => {
    const id = setInterval(() => { try { fn(); } catch (e) { abLog("error:", String(e)); } }, Math.max(4, ms));
    B.timers.push(id);
    return id;
  };
  const abFrame = (fn) => {
    let on = true;
    const loop = (t) => { if (!on) return; try { fn(t); } catch (e) { abLog("error:", String(e)); } B.rafs.push(requestAnimationFrame(loop)); };
    B.rafs.push(requestAnimationFrame(loop));
    const stop = () => { on = false; };
    B.stops.push(stop);
    return stop;
  };
${script}
})()`;
}

export const STOP_SCRIPT = `(() => {
  const B = window.__abBot;
  let note = "nothing was running";
  if (B) {
    B.timers.forEach(clearInterval); B.rafs.forEach(cancelAnimationFrame);
    B.stops.forEach((f) => { try { f(); } catch (e) {} });
    B.timers = []; B.rafs = []; B.stops = [];
    note = "stopped";
  }
  try { if (typeof window.__stop === "function") { window.__stop(); note = "stopped"; } } catch (e) {}
  return note;
})()`;

export const OUTPUT_SCRIPT = "(window.__abBot ? window.__abBot.log.slice(-50) : [])";
