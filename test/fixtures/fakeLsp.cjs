// A tiny stand-in language server for tests: Content-Length framing, a few methods, and a diagnostic on didOpen.
let buf = Buffer.alloc(0);
let configAnswered = false;
const send = (m) => { const b = Buffer.from(JSON.stringify(m)); process.stdout.write(Buffer.concat([Buffer.from(`Content-Length: ${b.length}\r\n\r\n`), b])); };
const texts = new Map();
function handle(m) {
  if (m.id === 900 && m.result) { configAnswered = Array.isArray(m.result) && m.result.length === 2; return; }
  switch (m.method) {
    case "initialize": send({ jsonrpc: "2.0", id: m.id, result: { capabilities: {} } }); break;
    case "initialized": send({ jsonrpc: "2.0", id: 900, method: "workspace/configuration", params: { items: [{}, {}] } }); break;
    case "textDocument/didOpen": {
      const { uri, text } = m.params.textDocument; texts.set(uri, text);
      send({ jsonrpc: "2.0", method: "textDocument/publishDiagnostics", params: { uri, diagnostics: [{ range: { start: { line: 0, character: 0 }, end: { line: 0, character: 3 } }, severity: 1, message: "fake problem ünï", source: "fake" }] } });
      break;
    }
    case "textDocument/didChange": texts.set(m.params.textDocument.uri, m.params.contentChanges[0].text); break;
    case "textDocument/hover": send({ jsonrpc: "2.0", id: m.id, result: { contents: { kind: "markdown", value: `hover L${m.params.position.line} cfg=${configAnswered} len=${(texts.get(m.params.textDocument.uri) || "").length}` } } }); break;
    case "textDocument/completion": send({ jsonrpc: "2.0", id: m.id, result: { isIncomplete: false, items: [{ label: "alpha", kind: 3, detail: "fn" }, { label: { label: "beta" }, kind: 6 }, { nolabel: true }] } }); break;
    case "textDocument/definition": send({ jsonrpc: "2.0", id: m.id, result: [{ uri: m.params.textDocument.uri, range: { start: { line: 2, character: 1 }, end: { line: 2, character: 4 } } }, { uri: "file:///etc/passwd", range: { start: { line: 0, character: 0 }, end: { line: 0, character: 1 } } }] }); break;
    case "shutdown": send({ jsonrpc: "2.0", id: m.id, result: null }); break;
    case "exit": process.exit(0); break;
    default: if (m.id !== undefined && m.method) send({ jsonrpc: "2.0", id: m.id, error: { code: -32601, message: "nope" } });
  }
}
process.stdin.on("data", (chunk) => {
  buf = Buffer.concat([buf, chunk]);
  for (;;) {
    const end = buf.indexOf("\r\n\r\n"); if (end < 0) return;
    const len = Number(/Content-Length: (\d+)/i.exec(buf.subarray(0, end).toString())[1]);
    if (buf.length < end + 4 + len) return;
    const body = buf.subarray(end + 4, end + 4 + len); buf = buf.subarray(end + 4 + len);
    handle(JSON.parse(body.toString("utf8")));
  }
});
